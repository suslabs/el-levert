import Handler from "../Handler.js";
import ReplyTracker from "./tracker/ReplyTracker.js";
import UserTracker from "./tracker/UserTracker.js";
import RateLimiter from "../../util/misc/RateLimiter.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";
import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";

function hasReplies(replies) {
    return Array.isArray(replies) ? !Util.empty(replies) : replies != null;
}

class MessageHandler extends Handler {
    static get rateLimiter() {
        if (this._rateLimiter === null) {
            const { commandRateLimit: limit, commandRateLimitWindow: window } = getConfig() ?? {};

            if (limit > 0 && window > 0) {
                this._rateLimiter = new RateLimiter(limit, window);
            }
        }

        return this._rateLimiter;
    }

    static set rateLimiter(val) {
        this._rateLimiter = val;
    }

    static resetRateLimiter() {
        this._rateLimiter?.destroy();
        this._rateLimiter = null;
    }

    handlesMessages = true;

    get rateLimiter() {
        return this.constructor.rateLimiter;
    }

    constructor(enabled, hasReplyTracker = true, hasUserTracker = false, options) {
        super(enabled, options);

        this.hasReplyTracker = hasReplyTracker;
        this.hasUserTracker = hasUserTracker;

        this.delivery = getClient().replyDelivery;
    }

    async checkRateLimit(msg) {
        if (this.rateLimiter === null) {
            return false;
        }

        let perm = getClient().permManager.getLevels().default;

        if (getClient().permManager.enabled) {
            perm = await getClient().permManager.maxLevel(msg.author.id);
        }

        if (getClient().permManager.allowed(perm, "mod")) {
            return false;
        }

        if (this.rateLimiter.check(msg.author.id)) {
            return false;
        }

        const waitMs = this.rateLimiter.getTimeToReset(msg.author.id),
            waitStr = Util.shortDuration(waitMs);

        const warning = fmt`${configEmoji("clock")} You are sending commands too fast. Please slow down! (${bold(waitStr)})`;

        await this.reply(msg, warning);
        return true;
    }

    getReply(msg, i = 0) {
        if (!this.hasReplyTracker) {
            return null;
        }

        const { replies } = this.replyTracker.getData(msg);

        if (Util.empty(replies)) {
            return null;
        }

        return Number.isInteger(i) ? (replies[i] ?? null) : replies;
    }

    async reply(msg, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const signal = options.signal ?? null;

        let msgReply = null;

        if (Array.isArray(data)) {
            msgReply = [];

            for (const [i, item] of data.entries()) {
                if (signal?.aborted) {
                    break;
                }

                const replyFunc = this._getReplyFunc(msg, i),
                    reply = await this._reply(replyFunc, item, i, options);

                if (reply != null) {
                    msgReply.push(reply);
                }
            }
        } else {
            const replyFunc = this._getReplyFunc(msg);
            msgReply = await this._reply(replyFunc, data, null, options);
        }

        if (this.hasReplyTracker && hasReplies(msgReply)) {
            this.replyTracker.addReply(msg, msgReply);
        }

        return msgReply;
    }

    async replyWithError(msg, err, type, out) {
        let msgReply = null;

        if (Array.isArray(err)) {
            msgReply = Array(err.length);

            type = ArrayUtil.guaranteeArray(type, err.length);
            out = ArrayUtil.guaranteeArray(out, err.length);

            for (const [i, msgOut] of err.entries()) {
                const replyFunc = this._getReplyFunc(msg, i);
                msgReply[i] = await this._replyWithExecError(msgOut, replyFunc, type[i], out[i]);
            }

            msgReply = msgReply.filter(Boolean);
        } else {
            type = ArrayUtil.guaranteeFirst(type);
            out = ArrayUtil.guaranteeFirst(out);

            const replyFunc = this._getReplyFunc(msg);
            msgReply = await this._replyWithExecError(err, replyFunc, type, out);
        }

        if (this.hasReplyTracker && hasReplies(msgReply)) {
            this.replyTracker.addReply(msg, msgReply);
        }

        return msgReply;
    }

    async contextReply(context, ...args) {
        return await this._contextReply(context, this.reply, this.editReply, ...args);
    }

    async contextReplyWithError(context, ...args) {
        return await this._contextReply(context, this.replyWithError, this.editReplyWithError, ...args);
    }

    async editReply(msg, data, options, i = 0) {
        options = ObjectUtil.guaranteeObject(options);

        const existing = this.getReply(msg, i);

        if (existing === null) {
            return await this.reply(msg, data, options);
        }

        const editOptions = {
            ...options,
            defaultContent: ""
        };

        if (Array.isArray(data)) {
            const [first, ...rest] = data,
                edited = await this._editReply(msg, existing, first, i, editOptions);

            if (!Util.empty(rest)) {
                await this.reply(msg, rest, options);
            }

            return edited;
        }

        return await this._editReply(msg, existing, data, i, editOptions);
    }

    async editReplyWithError(msg, err, type, out, i = 0, options) {
        options = ObjectUtil.guaranteeObject(options);

        const existing = this.getReply(msg, i);

        if (existing === null) {
            return await this.replyWithError(msg, err, type, out);
        }

        const errorOut = this._getErrorOutput(err, out);
        return await this._editReply(msg, existing, errorOut, i, options, type, out);
    }

    async editFromContext(context, ...args) {
        return await this.editReply(context.msg, ...args);
    }

    async delete(msg) {
        if (!this.hasReplyTracker) {
            return this._defaultDelete();
        }

        return await this.replyTracker.deleteWithCallback(msg, "reply", msg => msg.delete());
    }

    async deleteReplyFromContext(context) {
        return await this.delete(context.msg);
    }

    load() {
        if (this.hasReplyTracker) {
            this.replyTracker = new ReplyTracker(100);
        }

        if (this.hasUserTracker) {
            const userSweepInterval = this.options.userSweepInterval ?? 0;
            this.userTracker = new UserTracker(userSweepInterval);
        }
    }

    unload() {
        if (this.hasReplyTracker) {
            this.replyTracker.clear();
        }

        if (this.hasUserTracker) {
            this.userTracker.destroy();
        }

        this.constructor._rateLimiter?.clear();
    }

    static _emptyMessage = "Cannot send an empty message";

    static _isEmptyPayload(data) {
        if (TypeTester.isObject(data)) {
            return Util.empty(data.content) && Object.keys(data).every(key => key === "content");
        }

        return Util.empty(data);
    }

    static _rateLimiter = null;

    static _attachAbortCleanup(promise, signal) {
        promise
            .then(res => {
                if (signal.aborted && res != null) {
                    for (const msg of ArrayUtil.guaranteeArray(res)) {
                        msg.delete().catch(_ => {});
                    }
                }
            })
            .catch(_ => {});
    }

    static async _dispatchWithSignal(res, options) {
        options = ObjectUtil.guaranteeObject(options);

        const deleteOnAbort = options.deleteOnAbort ?? false,
            signal = options.signal ?? null;

        const promise = Promise.resolve(res);

        if (deleteOnAbort && signal !== null) {
            MessageHandler._attachAbortCleanup(promise, signal);
        }

        return await Util.raceSignal(promise, signal);
    }

    _sendTyping(msg) {
        msg.channel.sendTyping().catch(_ => {});
    }

    _getErrorOutput(err, out) {
        const errMsg = Util.getErrorMessage(err);

        return {
            content: fmt`${configEmoji("error")} Encountered exception while ${out}:`,
            ...DiscordUtil.getFileAttach(errMsg, "error.js")
        };
    }

    _getReplyFunc(msg, i) {
        return !Number.isInteger(i) || i <= 0 ? msg.reply.bind(msg) : msg.channel.send.bind(msg.channel);
    }

    async _replyWithEmptyMsg(replyFunc) {
        return await replyFunc(fmt(true)`${configEmoji("error")} ${MessageHandler._emptyMessage}.`);
    }

    async _replyWithExecError(err1, replyFunc, type, out) {
        const action = FormattedText.materialize(out, false);
        getLogger().error(`${Util.capitalize(action)} failed:`, err1);

        try {
            const data = this._getErrorOutput(err1, out),
                payload = await this.delivery.renderer.prepare(data);

            return await replyFunc(payload);
        } catch (err2) {
            getLogger().error(`Reporting ${type} error failed:`, err2);
            return null;
        }
    }

    async _runReplyFunc(replyFunc, data, i, type, out, handleEmptyMessage, options) {
        const signal = options.signal ?? null,
            session = options.session ?? null;

        if (signal?.aborted) {
            return null;
        }

        const n = i != null ? ` ${i}` : "";
        out += n;

        const handleError = err => this._replyWithExecError(err, replyFunc, type, out);

        try {
            const res = Util.maybeAsyncThen(
                () => this.delivery.renderer.prepare(data, options),
                payload => {
                    if (MessageHandler._isEmptyPayload(payload)) {
                        return handleEmptyMessage(handleError);
                    }

                    return this.delivery.dispatch(replyFunc, payload, options);
                }
            );

            return await MessageHandler._dispatchWithSignal(res, options);
        } catch (err) {
            if (signal?.aborted) {
                return null;
            } else if (session !== null) {
                throw err;
            }

            if (isErrorCode("emptyMessage", err)) {
                return await handleEmptyMessage(handleError);
            }

            return await handleError(err);
        }
    }

    async _reply(replyFunc, data, i, options) {
        return await this._runReplyFunc(
            replyFunc,
            data,
            i,
            "reply",
            "sending reply",
            async handleError => await this._replyWithEmptyMsg(replyFunc).catch(err => handleError(err)),
            options
        );
    }

    async _editReply(msg, existing, data, i = 0, options, type = "edit", out = "editing reply") {
        const editFunc = existing.edit.bind(existing),
            edited = await this._runReplyFunc(editFunc, data, i, type, out, () => editFunc(" "), options);

        if (edited != null && this.hasReplyTracker) {
            this.replyTracker.editReply(msg, existing, edited);
        }

        return edited;
    }

    async _contextReply(context, replyFunc, editFunc, ...args) {
        if (context.processingReplySent && this.getReply(context.msg) !== null) {
            return await editFunc.call(this, context.msg, ...args);
        } else {
            return await replyFunc.call(this, context.msg, ...args);
        }
    }
}

export default MessageHandler;
