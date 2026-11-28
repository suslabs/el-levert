import AIConversation from "./AIConversation.js";
import AIRequest from "./AIRequest.js";
import AIReplyControls from "./AIReplyControls.js";
import AIReplyUpdater from "./AIReplyUpdater.js";
import AIReplyView from "./AIReplyView.js";
import AIPromptGuard from "../../ai/AIPromptGuard.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import LoggerUtil from "../../util/LoggerUtil.js";

import AIError from "../../errors/AIError.js";

class AIReply {
    static expectedErrors = new Set(["AIError", "AxiosError"]);

    static resolveConversation(ctx) {
        const stored = getClient().aiManager.getConversation(ctx.replyMsg?.id);

        if (stored !== null) {
            return stored;
        }

        const turns = [];

        let previous = ctx.previousContext,
            answerMsg = ctx.replyMsg,
            rootRequest = { msg: ctx.msg, replyMsg: ctx.replyMsg };

        while (previous !== null) {
            turns.unshift(
                { role: "user", text: previous.argsText },
                {
                    role: "model",
                    text: AIReplyView.getAnswerText(answerMsg),
                    expert: AIReplyView.isExpertAnswer(answerMsg)
                }
            );

            rootRequest = { msg: previous.msg, replyMsg: previous.replyMsg };
            answerMsg = previous.replyMsg;
            previous = previous.previousContext;
        }

        return new AIConversation({ rootRequest, turns });
    }

    static getHistory(ctx) {
        return AIReply.resolveConversation(ctx).turns;
    }

    constructor(ctx, conversation = null) {
        conversation ??= ctx.isInteraction ? new AIConversation() : AIReply.resolveConversation(ctx);

        this.ctx = ctx;
        this.conversation = conversation;
        this.request = ctx.isInteraction
            ? AIRequest.fromInteraction(ctx.interaction, ctx.interactionContext.session.context, conversation)
            : AIRequest.fromCommand(ctx, conversation);

        this.replace = ctx.isInteraction && ctx.isAuthor && getConfig().ai.followUpsEditAnswer;

        this.view = new AIReplyView(ctx.isInteraction && !this.replace ? ctx.interaction.user.id : null);
        this.updater = new AIReplyUpdater(ctx, this.replace);
        this.controls = new AIReplyControls(this);

        this.controller = new AbortController();
    }

    get cancelled() {
        return this.controller.signal.aborted;
    }

    async answer(question, history = this.conversation.turns) {
        const aiManager = getClient().aiManager;

        const userId = this.request.author.id,
            isAdmin = await AIReply._isAdmin(userId);

        if (!isAdmin && !aiManager.rateLimiter.check(userId)) {
            const waitTime = aiManager.rateLimiter.getTimeToReset(userId);
            return await this.ctx.reply(this.view.renderCooldown(waitTime), { ephemeral: true });
        }

        const unlimitedTime = isAdmin && aiManager.unlimitedTimeForAdmins;

        if (unlimitedTime) {
            this.ctx.disableTimeout();
        }

        const session = this.controls.createSession(this.ctx),
            timeLimit = unlimitedTime ? -1 : aiManager.timeLimit;

        let keepSession = false;

        try {
            const msg = await this._run(question, history, timeLimit);
            keepSession = this.controls.hasFollowUps && msg !== null;

            return msg;
        } finally {
            if (!keepSession) {
                getClient().interactionHandler.unregisterSession(session.id);
            }
        }
    }

    async cancel() {
        this.controller.abort();
        await this.updater.close();
    }

    static async _isAdmin(userId) {
        const permManager = getClient().permManager;

        let perm = permManager.getLevels().default;

        if (permManager.enabled) {
            perm = await permManager.maxLevel(userId);
        }

        return permManager.allowed(perm, "admin");
    }

    async _run(question, history, timeLimit) {
        const aiManager = getClient().aiManager;

        await this.updater.start(this.view.renderThinking(this.controls));

        let result;

        try {
            result = await aiManager.ask(question, this.request, {
                history,
                timeLimit,
                signal: this.controller.signal,
                onProgress: session => this.updater.update(this.view.renderProgress(session, this.controls))
            });
        } catch (err) {
            if (this.cancelled) {
                return null;
            }

            if (!AIReply.expectedErrors.has(err.name)) {
                getLogger().error(`AI answer failed (${LoggerUtil.formatErrorSummary(err, aiManager.redactLogText)}).`);
                err = new AIError("The AI could not finish this answer");
            } else if (aiManager.promptGuard.contains(err.message)) {
                err = new AIError(AIPromptGuard.refusal);
            }

            return await this.updater.finish(this.view.renderError(err));
        }

        if (this.cancelled) {
            return null;
        }

        const updatedConversation = this.conversation.addTurn(question, result);

        if (!Util.empty(result.followUps)) {
            this.controls.setFollowUps(result.followUps, updatedConversation);
        }

        const msg = await this.updater.finish(this.view.renderResult(result, this.controls));

        if (Util.nonemptyString(msg?.id)) {
            aiManager.saveConversation(msg.id, updatedConversation);
        }

        if (this.controls.hasFollowUps) {
            this.controls.session.setMessage(msg);
        }

        return msg;
    }
}

export default AIReply;
