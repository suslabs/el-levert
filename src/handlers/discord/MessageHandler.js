import { bold } from "discord.js";

import Handler from "../Handler.js";

import DiscordReplyRenderer from "../../structures/views/DiscordReplyRenderer.js";
import ReplyTracker from "./tracker/ReplyTracker.js";
import UserTracker from "./tracker/UserTracker.js";

import { getClient, getConfig, getEmoji, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";
import RateLimiter from "../../util/misc/RateLimiter.js";

import HandlerError from "../../errors/HandlerError.js";

function hasReplies(replies) {
    return Array.isArray(replies) ? !Util.empty(replies) : replies != null;
}

class MessageHandler extends Handler {
    static get rateLimiter() {
        if (this._rateLimiter === null) {
            const config = getConfig();

            if (config != null) {
                const limit = config.commandRateLimit,
                    window = config.commandRateLimitWindow;

                if (limit > 0 && window > 0) {
                    this._rateLimiter = new RateLimiter(limit, window);
                }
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

        this.renderer = new DiscordReplyRenderer(getConfig(), this.options.useConfigLimits);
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

        const waitBold = bold(waitStr),
            warning = `${getEmoji("clock")} You are sending commands too fast. Please slow down! (${waitBold})`;

        await this.reply(msg, warning);
        return true;
    }

    getReply(msg, i = 0) {
        if (!this.hasReplyTracker) {
            return null;
        }

        const { replies } = this.replyTracker.getData(msg);

        if (!Array.isArray(replies) || Util.empty(replies)) {
            return null;
        }

        return Number.isInteger(i) ? (replies[i] ?? null) : replies;
    }

    async reply(msg, data, options) {
        options = ObjectUtil.guaranteeObject(options);
        let msgReply = null;

        if (Array.isArray(data)) {
            msgReply = [];

            for (const [i, item] of data.entries()) {
                if (options.signal?.aborted) {
                    break;
                }

                const msgOut = this.renderer.render(item, options);
                const replyFunc = this._getReplyFunc(msg, i);
                const reply = await this._reply(msg, replyFunc, msgOut, i, options);
                if (reply != null) {
                    msgReply.push(reply);
                }
            }
        } else {
            const out = this.renderer.render(data, options);
            const replyFunc = this._getReplyFunc(msg);
            msgReply = await this._reply(msg, replyFunc, out, null, options);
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
        const existing = this.getReply(msg, i);

        if (existing === null) {
            return await this.reply(msg, data, options);
        }

        options = ObjectUtil.guaranteeObject(options);

        const editOptions = {
            ...options,
            defaultContent: ""
        };

        if (Array.isArray(data)) {
            const [first, ...rest] = data;
            const out = this.renderer.render(first, editOptions);
            const edited = await this._editReply(msg, existing, out, i, options);

            if (!Util.empty(rest)) {
                await this.reply(msg, rest, options);
            }

            return edited;
        }

        return await this._editReply(msg, existing, this.renderer.render(data, editOptions), i, options);
    }

    async editReplyWithError(msg, err, type, out, i = 0, options) {
        const existing = this.getReply(msg, i);

        if (existing === null) {
            return await this.replyWithError(msg, err, type, out);
        }

        const errorOut = this.renderer.render(this._getErrorOutput(err, out));
        return await this._editReply(msg, existing, errorOut, i, options, type, out);
    }

    async editFromContext(context, ...args) {
        return await this.editReply(context.msg, ...args);
    }

    async sendTo(recipient, data, options) {
        const out = this.renderer.render(data, options);
        const payload = await this.renderer.prepareUpload(out, options);
        return await this._deliver(recipient.send.bind(recipient), payload, options);
    }

    async editMessage(message, data, options) {
        const out = this.renderer.render(data, options);
        return await message.edit(await this.renderer.prepareUpload(out, options));
    }

    async interactionReply(interaction, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (Array.isArray(data)) {
            const replies = [];
            const replyOptions = { ...options, fetchMessage: true };
            for (const item of data) {
                const followUp = !Util.empty(replies);
                replies.push(await this._sendInteractionReply(interaction, item, replyOptions, followUp));
            }

            return replies;
        }

        return await this._sendInteractionReply(interaction, data, options, false);
    }

    async interactionUpdate(interaction, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (Array.isArray(data)) {
            throw new HandlerError("An interaction update accepts one message");
        }

        const out = this.renderer.render(data, options);
        const payload = await this.renderer.prepareUpload(out, options);

        let msg;
        if (interaction.deferred || interaction.replied) {
            msg = await interaction.editReply(payload);
        } else if (options.fetchMessage) {
            const response = await interaction.update({ ...payload, withResponse: true });
            msg = response.resource?.message ?? (await interaction.fetchReply());
        } else {
            return await interaction.update(payload);
        }

        options.session?.setMessage(msg, (_, data) => interaction.editReply(data));
        return msg;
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

    async _sendInteractionReply(interaction, data, options, followUp) {
        const out = this.renderer.render(data, options);
        const payload = await this.renderer.prepareUpload(out, options);

        const ephemeral = options.ephemeral ?? false;
        const session = options.session ?? null;

        if (interaction.deferred && !interaction.replied && !followUp && options.followUp !== true) {
            if (session !== null && (ephemeral || interaction.ephemeral)) {
                session.setEditor((_, data) => interaction.editReply(data));
            }

            return await this._deliver(interaction.editReply.bind(interaction), payload, options);
        }

        if (interaction.replied || interaction.deferred) {
            if (session !== null && ephemeral) {
                session.setEditor((msg, data) => interaction.webhook.editMessage(msg.id, data));
            }

            return await this._deliver(interaction.followUp.bind(interaction), { ...payload, ephemeral }, options);
        }

        if (session !== null && ephemeral) {
            session.setEditor((_, data) => interaction.editReply(data));
        }

        if (options.fetchMessage) {
            const response = await this._deliver(
                interaction.reply.bind(interaction),
                { ...payload, ephemeral, withResponse: true },
                options
            );
            return response.resource?.message ?? (await interaction.fetchReply());
        }

        return await this._deliver(interaction.reply.bind(interaction), { ...payload, ephemeral }, options);
    }

    _getErrorOutput(err, out) {
        const errMsg = Util.getErrorMessage(err);

        return {
            content: `${getEmoji("error")} Encountered exception while ${out}:`,
            ...DiscordUtil.getFileAttach(errMsg, "error.js")
        };
    }

    _getReplyFunc(msg, i) {
        return !Number.isInteger(i) || i <= 0 ? msg.reply.bind(msg) : msg.channel.send.bind(msg.channel);
    }

    async _replyWithEmptyMsg(replyFunc) {
        return await replyFunc(`${getEmoji("error")} ${MessageHandler._emptyMessage}.`);
    }

    async _replyWithExecError(err1, replyFunc, type, out) {
        getLogger().error(`${Util.capitalize(out)} failed:`, err1);

        if (typeof replyFunc !== "function") {
            return null;
        }

        try {
            const outData = this.renderer.render(this._getErrorOutput(err1, out));
            return await replyFunc(await this.renderer.prepareUpload(outData));
        } catch (err2) {
            getLogger().error(`Reporting ${type} error failed:`, err2);
            return null;
        }
    }

    async _runReplyFunc(replyFunc, data, i, type, out, handleEmptyMessage, options) {
        if (typeof replyFunc !== "function") {
            return null;
        }

        options = ObjectUtil.guaranteeObject(options);

        if (options.signal?.aborted) {
            return null;
        }

        const n = i != null ? ` ${i}` : "";
        out += n;

        const handleError = err => this._replyWithExecError(err, replyFunc, type, out);

        if (MessageHandler._isEmptyPayload(data)) {
            return await handleEmptyMessage(handleError);
        }

        try {
            const res = Util.maybeAsyncThen(this.renderer.prepareUpload(data, options), payload =>
                this._deliver(replyFunc, payload, options)
            );
            return await MessageHandler._dispatchWithSignal(res, options);
        } catch (err) {
            if (options.signal?.aborted) {
                return null;
            } else if (options.session != null) {
                throw err;
            }

            if (isErrorCode("emptyMessage", err)) {
                return await handleEmptyMessage(handleError);
            }

            return await handleError(err);
        }
    }

    async _reply(msg, replyFunc, data, i, options) {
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

    async _edit(msg, editFunc, data, i, options, type = "edit", out = "editing reply") {
        return await this._runReplyFunc(editFunc, data, i, type, out, async () => await editFunc(" "), options);
    }

    async _editReply(msg, existing, data, i = 0, options, type = "edit", out = "editing reply") {
        const edited = await this._edit(msg, existing.edit.bind(existing), data, i, options, type, out);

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

    _deliver(send, payload, options) {
        options?.signal?.throwIfAborted();

        const session = options?.session;
        if (session != null) {
            getClient().interactionHandler.registerSession(session);
        }

        return send(payload);
    }
}

export default MessageHandler;
