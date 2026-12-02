import AIConversation from "./AIConversation.js";
import AIRequest from "./AIRequest.js";
import AIReplyUpdater from "./AIReplyUpdater.js";
import AIReplyView from "../views/AIReplyView.js";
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
            replyMsg = ctx.replyMsg;

        while (previous !== null) {
            if (replyMsg !== null) {
                turns.unshift({
                    role: "model",
                    text: AIReplyView.getAnswerText(replyMsg),
                    expert: AIReplyView.isExpertAnswer(replyMsg)
                });
            }

            const question = (previous.arg("question") ?? "").trim();
            turns.unshift(AIConversation.userTurn(question, previous.msg));

            replyMsg = previous.replyMsg;
            previous = previous.previousContext;
        }

        return new AIConversation({ replyMsg, turns });
    }

    constructor(ctx, conversation = null) {
        conversation ??= AIReply.resolveConversation(ctx);

        this.ctx = ctx;
        this.conversation = conversation;
        this.request = AIRequest.fromContext(ctx, conversation.replyMsg);

        this.replace = ctx.isInteraction && ctx.interactionContext.isViewOwner && getConfig().ai.followUpsEditAnswer;

        const pingUser = ctx.isInteraction && !this.replace ? this.request.author.id : null;
        this.view = new AIReplyView(this, getClient().replyDelivery.renderer, pingUser);
        this.updater = new AIReplyUpdater(ctx, this.replace);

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

        const timeLimit = unlimitedTime ? -1 : aiManager.timeLimit;

        let keepSession = false;

        try {
            const msg = await this._run(question, history, timeLimit);
            keepSession = this.view.hasFollowUps && msg !== null;

            return msg;
        } finally {
            if (!keepSession) {
                this.view.closeSession();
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

        const ownerId = this.request.author.id,
            msgStart = await this.updater.start(() =>
                this.view.publish(this.ctx, () => this.view.renderThinking(), { sessionOptions: { ownerId } })
            );

        if (msgStart == null) {
            return null;
        }

        let result;

        try {
            result = await aiManager.ask(question, this.request, {
                history,
                timeLimit,
                signal: this.controller.signal,
                onProgress: session => this.updater.update(this.view.renderProgress(session))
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

            const view = this.view.renderError(err);
            return await this.updater.finish(view);
        }

        if (this.cancelled) {
            return null;
        }

        const updatedConversation = this.conversation.addTurn(question, result, this.request.msg);

        const view = this.view.renderResult(result),
            msg = await this.updater.finish(view);

        if (Util.nonemptyString(msg?.id)) {
            aiManager.saveConversation(msg.id, updatedConversation);
        }

        if (msg !== null && !Util.empty(result.followUps)) {
            this.view.session.setMessage(msg);
            this.view.setFollowUps(result.followUps, updatedConversation);
        }

        return msg;
    }
}

export default AIReply;
