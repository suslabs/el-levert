import AIConversation from "./AIConversation.js";
import AIRequest from "./AIRequest.js";
import AIPromptGuard from "../../ai/AIPromptGuard.js";
import AIReplyView from "../views/AIReplyView.js";
import LiveReply from "../views/LiveReply.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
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

    constructor(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        const conversation = options.conversation ?? null,
            followUp = options.followUp ?? null,
            isFollowUp = conversation !== null && ctx.isInteraction;

        this.ctx = ctx;
        this.conversation = conversation ?? AIReply.resolveConversation(ctx);
        this.request = AIRequest.fromContext(ctx, this.conversation.replyMsg);
        this.followUp = isFollowUp ? followUp : null;

        this.replace = isFollowUp && ctx.interactionContext.isViewOwner && getConfig().ai.followUpsEditAnswer;
        const pingUser = isFollowUp && !this.replace ? this.request.author.id : null;

        this.view = new AIReplyView(getClient().replyDelivery.renderer, {
            pingUser,
            followUp: this.followUp,
            onAnswerNow: () => this.requestAnswerNow(),
            createReply: (nextCtx, nextConversation, nextFollowUp) =>
                new AIReply(nextCtx, { conversation: nextConversation, followUp: nextFollowUp })
        });

        this.live = new LiveReply(ctx, this.view, { replace: this.replace, label: "AI progress" });
        this._session = null;
    }

    requestAnswerNow() {
        const session = this._session;

        if (session === null || !session.answerNow()) {
            return false;
        }

        this.live.update(session);
        return true;
    }

    async answer(question, onPublish) {
        const aiManager = getClient().aiManager;

        const userId = this.request.author.id,
            isAdmin = await getClient().permManager.isAdmin(userId);

        if (!isAdmin && !aiManager.rateLimiter.check(userId)) {
            const waitTime = aiManager.rateLimiter.getTimeToReset(userId);
            return await this.ctx.reply(this.view.renderCooldown(waitTime), { ephemeral: true });
        }

        const timeLimit = isAdmin && aiManager.unlimitedTimeForAdmins ? -1 : aiManager.timeLimit;

        try {
            return await this.live.run(
                live =>
                    aiManager.ask(question, this.request, {
                        history: this.conversation.turns,
                        timeLimit,
                        signal: live.signal,
                        onSession: session => {
                            this._session = session;
                        },
                        onProgress: session => live.update(session)
                    }),
                {
                    ownerId: userId,
                    onPublish,
                    onError: err => AIReply._mapError(err),
                    onComplete: (result, msg) => this._completeAnswer(question, result, msg)
                }
            );
        } finally {
            this._session = null;
        }
    }

    async answerFollowUp(onPublish) {
        if (this.followUp === null) {
            throw new AIError("No follow-up selected");
        }

        return await this.answer(this.followUp.question, onPublish);
    }

    static _mapError(err) {
        const aiManager = getClient().aiManager;

        if (!AIReply.expectedErrors.has(err.name)) {
            getLogger().error(`AI answer failed (${LoggerUtil.formatErrorSummary(err, aiManager.redactLogText)}).`);
            return new AIError("The AI could not finish this answer");
        } else if (aiManager.promptGuard.contains(err.message)) {
            return new AIError(AIPromptGuard.refusal);
        }

        return err;
    }

    _completeAnswer(question, result, msg) {
        const updatedConversation = this.conversation.addTurn(question, result, this.request.msg);

        if (Util.nonemptyString(msg?.id)) {
            getClient().aiManager.saveConversation(msg.id, updatedConversation);
        }

        if (Util.empty(result.followUps)) {
            return false;
        }

        this.view.setFollowUps(result.followUps, updatedConversation);
        return true;
    }
}

export default AIReply;
