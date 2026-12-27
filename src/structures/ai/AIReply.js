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

        if (this.replace && options.view != null) {
            this.view = options.view;
            this.view.setAnswerNowHandler(() => this.requestAnswerNow());
        } else {
            const pingUser = isFollowUp && !this.replace ? this.request.author.id : null;

            this.view = new AIReplyView(getClient().replyDelivery.renderer, {
                pingUser,
                followUp: this.followUp,
                onAnswerNow: () => this.requestAnswerNow(),
                createReply: (nextCtx, nextConversation, nextFollowUp, view) =>
                    new AIReply(nextCtx, { conversation: nextConversation, followUp: nextFollowUp, view })
            });
        }

        this.live = new LiveReply(ctx, this.view, { replace: this.replace, label: "AI progress" });
        this._session = null;
    }

    requestAnswerNow() {
        const session = this._session;

        if (session === null || !session.answerNow()) {
            return false;
        }

        this.live.update(session, { immediate: true });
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

        const reuseSession = this.replace && this.view.session !== null && this.view.session.active;

        try {
            return await this.live.run(
                async live => {
                    const result = await aiManager.ask(question, this.request, {
                        history: this.conversation.turns,
                        timeLimit,
                        signal: live.signal,
                        onSession: session => {
                            this._session = session;
                        },
                        onProgress: session => {
                            const immediate = session.canAnswerNow !== this.view.canAnswerNow;
                            live.update(session, { immediate });
                        }
                    });

                    if (!live.signal?.aborted) {
                        const updatedConversation = this.conversation.addTurn(question, result, this.request.msg);

                        this.view.controls.recordCompletion(
                            question,
                            this.followUp,
                            result,
                            updatedConversation,
                            this.view.session?.message ?? null
                        );
                    }

                    return result;
                },
                {
                    ownerId: userId,
                    reuseSession,
                    preserveSessionOnCancel: reuseSession,
                    onPublish: async () => {
                        if (typeof onPublish === "function") {
                            await onPublish();
                        }

                        if (reuseSession) {
                            this.view.setNode({ followUp: this.followUp, filesOmitted: false });
                        }
                    },
                    onError: err => AIReply._mapError(err),
                    onRecover: reuseSession ? (mappedErr, live) => this._recoverParent(mappedErr, live) : undefined,
                    onComplete: (result, msg) => this._completeAnswer(msg)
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

    async _recoverParent(mappedErr, live) {
        const active = this.view.controls.history.active;

        if (active === null) {
            return false;
        }

        this.view.setNode(active);
        await live.finish(this.view.renderResult(active.result));
        await this.ctx.reply(this.view.formatError(mappedErr), { ephemeral: true, followUp: true });

        return true;
    }

    _completeAnswer(msg) {
        const active = this.view.controls.history.active;

        if (active !== null && Util.nonemptyString(msg?.id)) {
            getClient().aiManager.saveConversation(msg.id, active.conversation);
        }

        return this.view.controls.hasActiveControls;
    }
}

export default AIReply;
