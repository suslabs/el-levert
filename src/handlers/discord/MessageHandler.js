import Handler from "../Handler.js";
import ReplyTracker from "./tracker/ReplyTracker.js";
import MessageLimiter from "../../client/reply/limits/MessageLimiter.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";
import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";
import RateLimiter from "../../util/misc/RateLimiter.js";
import SharedResource from "../../util/misc/SharedResource.js";

function indexOut(out, i) {
    return i === null || i === 0 ? out : fmt`${out} ${i}`;
}

class MessageHandler extends Handler {
    static handlesMessages = true;
    static trackLimit = 100;

    static get rateLimiter() {
        return MessageHandler._rateLimiter.get();
    }

    static set rateLimiter(val) {
        MessageHandler._rateLimiter.set(val);
    }

    static resetRateLimiter() {
        MessageHandler._rateLimiter.reset();
    }

    static logExecError(err, out) {
        const action = FormattedText.materialize(out, false);
        getLogger().error(`${Util.capitalize(action)} failed:`, err);
    }

    static formatErrorOutput(err, out) {
        const errMsg = Util.getErrorMessage(err);

        return {
            content: fmt`${configEmoji("error")} Encountered exception while ${out}:`,
            ...DiscordUtil.getFileAttach(errMsg, "error.js")
        };
    }

    constructor(enabled, hasReplyTracker = true, options) {
        super(enabled, options);

        this.replyTracker = new ReplyTracker(hasReplyTracker ? this.constructor.trackLimit : 0);
        this.delivery = getClient().replyDelivery;
    }

    get hasReplyTracker() {
        return this.replyTracker.enableTracking;
    }

    get rateLimiter() {
        return MessageHandler.rateLimiter;
    }

    async checkRateLimit(msg, onRateLimit = null) {
        if (this.rateLimiter === null || (await getClient().permManager.isMod(msg.author.id))) {
            return false;
        }

        if (this.rateLimiter.check(msg.author.id)) {
            return false;
        }

        const waitMs = this.rateLimiter.getTimeToReset(msg.author.id),
            waitStr = Util.shortDuration(waitMs);

        const warning = fmt`${configEmoji("clock")} You are sending commands too fast. Please slow down! (${bold(waitStr)})`;

        if (typeof onRateLimit === "function") {
            await onRateLimit(warning);
        } else {
            await this.editReply(msg, warning, { replyOnMissing: true });
        }

        return true;
    }

    getReply(msg, i = 0) {
        const replies = this.replyTracker.getData(msg).replies;

        if (Util.empty(replies)) {
            return null;
        }

        return Number.isInteger(i) ? (replies[i] ?? null) : replies;
    }

    async reply(msg, data, options) {
        options = ObjectUtil.guaranteeObject(options);
        return await this._reply(msg, data, (item, i) => this._sendReply(msg, item, i, options), options);
    }

    async replyWithError(msg, err, type, out, options) {
        options = ObjectUtil.guaranteeObject(options);

        const entries = MessageHandler._normalizeErrors(err, type, out);

        if (Array.isArray(err) && Util.empty(entries)) {
            return [];
        }

        const data = Array.isArray(err) ? entries : Util.first(entries);
        return await this._reply(msg, data, (entry, i) => this._sendError(msg, entry, i, options), options);
    }

    async contextReply(context, ...args) {
        const reply = context.processingReplySent ? this.editReply : this.reply;
        return await reply.call(this, context.msg, ...args);
    }

    async contextReplyWithError(context, ...args) {
        const reply = context.processingReplySent ? this.editReplyWithError : this.replyWithError;
        return await reply.call(this, context.msg, ...args);
    }

    async editReply(msg, data, options, i = 0) {
        options = ObjectUtil.guaranteeObject(options);

        const existing = this.getReply(msg, i);

        if (existing === null) {
            return await this.reply(msg, data, options);
        }

        data = ArrayUtil.guaranteeArray(data);

        if (Util.empty(data)) {
            return null;
        }

        const target = { msg, i, existing };
        const edited = await this._editReply(target, Util.first(data), null, options);

        if (edited !== null && Util.multiple(data)) {
            await this._reply(msg, data.slice(1), (item, idx) => this._sendReply(msg, item, idx + 1, options), options);
        }

        return edited;
    }

    async editReplyWithError(msg, err, type, out, options, i = 0) {
        options = ObjectUtil.guaranteeObject(options);

        const existing = this.getReply(msg, i);

        if (existing === null) {
            return await this.replyWithError(msg, err, type, out, options);
        }

        const entries = MessageHandler._normalizeErrors(err, type, out);

        if (Util.empty(entries)) {
            return null;
        }

        const first = Util.first(entries);

        MessageHandler.logExecError(first.err, first.out);

        const target = { msg, i, existing };
        const data = MessageHandler.formatErrorOutput(first.err, first.out);

        const edited = await this._editReply(target, data, { type: first.type, out: first.out }, options);

        if (edited !== null && Util.multiple(entries)) {
            await this._reply(
                msg,
                entries.slice(1),
                (entry, idx) => this._sendError(msg, entry, idx + 1, options),
                options
            );
        }

        return edited;
    }

    async contextEdit(context, ...args) {
        return await this.editReply(context.msg, ...args);
    }

    async delete(msg) {
        return await this.replyTracker.deleteWithCallback(msg, "reply", reply => reply.delete());
    }

    async contextDeleteReply(context) {
        return await this.delete(context.msg);
    }

    load() {
        MessageHandler._rateLimiter.acquire(this);
    }

    unload() {
        this.replyTracker.clear();
        MessageHandler._rateLimiter.release(this);
    }

    static _rateLimiter = new SharedResource(
        () => {
            const { commandRateLimit: limit, commandRateLimitWindow: window } = getConfig();
            return limit > 0 && window > 0 ? new RateLimiter(limit, window) : null;
        },
        { destroy: limiter => limiter.destroy() }
    );

    static _normalizeErrors(err, type, out) {
        const errs = ArrayUtil.guaranteeArray(err),
            types = ArrayUtil.guaranteeArray(type, errs.length),
            outs = ArrayUtil.guaranteeArray(out, errs.length);

        return errs.map((item, i) => ({
            err: item,
            type: types[i],
            out: outs[i]
        }));
    }

    _sendTyping(msg) {
        msg.channel.sendTyping().catch(_ => {});
    }

    async _reply(msg, data, cb, options) {
        let result;

        if (Array.isArray(data)) {
            result = [];

            for (const [i, item] of data.entries()) {
                if (options.signal?.aborted) {
                    break;
                }

                const reply = await cb(item, i);

                if (reply !== null) {
                    result.push(reply);
                }
            }

            if (Util.empty(result)) {
                return result;
            }
        } else {
            result = await cb(data, null);

            if (result === null) {
                return null;
            }
        }

        this.replyTracker.addReply(msg, result);
        return result;
    }

    _getReplyTarget(msg, i) {
        if (i === null || i === 0) {
            return this.delivery.replyToMessage.bind(this.delivery, msg);
        } else {
            return this.delivery.sendTo.bind(this.delivery, msg.channel);
        }
    }

    _sendError(msg, entry, i, options) {
        const send = this._getReplyTarget(msg, i);
        return this._replyWithExecError(entry.err, send, { type: entry.type, out: entry.out }, options);
    }

    async _replyWithExecError(err, send, report, options) {
        if (options.signal?.aborted) {
            return null;
        }

        const { type, out } = report;
        MessageHandler.logExecError(err, out);

        try {
            const data = MessageHandler.formatErrorOutput(err, out),
                reportOptions = { ...options, throwOnFailure: true };

            return await send(data, reportOptions);
        } catch (reportErr) {
            if (options.signal?.aborted) {
                return null;
            }

            getLogger().error(`Reporting ${type} error failed:`, reportErr);

            return null;
        }
    }

    async _sendReply(msg, data, i, options) {
        const send = this._getReplyTarget(msg, i);

        try {
            return await send(data, options);
        } catch (err) {
            if (options.signal?.aborted) {
                return null;
            }

            if (MessageLimiter.shouldThrow(options)) {
                throw err;
            }

            const out = indexOut("sending reply", i);
            return await this._replyWithExecError(err, send, { type: "reply", out }, options);
        }
    }

    async _editReply(target, data, report, options) {
        report ??= { type: "edit", out: "editing reply" };

        const { msg, existing, i } = target,
            send = this.delivery.editMessage.bind(this.delivery, existing);

        let edited = null;

        try {
            edited = await send(data, options);
        } catch (err) {
            if (options.signal?.aborted) {
                return null;
            }

            if (MessageLimiter.shouldThrow(options)) {
                throw err;
            }

            if (isErrorCode("unknownMessage", err)) {
                if (options.replyOnMissing) {
                    edited = await this._sendReply(msg, data, i, options);
                } else {
                    getLogger().warn(`Tracked reply ${existing.id} no longer exists for edit.`);
                }

                if (edited === null) {
                    this.replyTracker.deleteReply(msg, existing);
                }
            } else {
                const { type, out } = report,
                    indexed = indexOut(out, i);

                edited = await this._replyWithExecError(err, send, { type, out: indexed }, options);
            }
        }

        if (edited !== null) {
            this.replyTracker.editReply(msg, existing, edited);
        }

        return edited;
    }
}

export default MessageHandler;
