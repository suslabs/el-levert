import { getConfig } from "../client/clientInstance.js";

import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import DiscordUtil from "../util/DiscordUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

import HandlerError from "../errors/HandlerError.js";

class Handler {
    static priority = 0;
    static handlesMessages = false;

    constructor(enabled = true, options) {
        if (!Util.nonemptyString(this.name)) {
            throw new HandlerError("Handler must have a name");
        }

        FunctionUtil.requireFunction(this.execute, HandlerError, "Child class must have an execute function");

        this.enabled = enabled;

        options = ObjectUtil.guaranteeObject(options);
        this.options = options;

        this.priority = options.priority ?? this.constructor.priority;
        this.handlesMessages = options.handlesMessages ?? this.constructor.handlesMessages;

        const minResponseTime = options.minResponseTime ?? getConfig().commands.minResponseTime,
            globalTimeLimit = options.globalTimeLimit ?? getConfig().commands.globalTimeLimit;

        this.minResponseTime = Util.normalizeLimit(minResponseTime);
        this.globalTimeLimit = Util.normalizeLimit(globalTimeLimit);

        FunctionUtil.wrapMethods(this, ["load", "unload", "execute", "delete", "resubmit"]);
    }

    get name() {
        return ObjectUtil.resolveName(this.constructor);
    }

    static _formatMessageOrigin(msg) {
        return `user ${DiscordUtil.formatUser(msg.author).render(false)} in channel ${msg.channel.id} (${DiscordUtil.formatChannelName(msg.channel)})`;
    }

    _execute(...args) {
        if (!this.enabled) {
            return false;
        }

        return this._childExecute.apply(this, args) ?? false;
    }

    _delete(...args) {
        if (!this.enabled) {
            return false;
        }

        return FunctionUtil.applyOr(this._childDelete, this, args, this._defaultDelete);
    }

    _defaultDelete() {
        return false;
    }

    _resubmit(...args) {
        if (!this.enabled) {
            return false;
        }

        return FunctionUtil.applyOr(this._childResubmit, this, args, this._defaultResubmit);
    }

    async _defaultResubmit(...args) {
        const deleted = await this.delete(...args),
            executed = await this.execute(...args);

        return Boolean(deleted || executed);
    }

    _load(...args) {
        if (!this.enabled) {
            return;
        }

        return FunctionUtil.apply(this._childLoad, this, args);
    }

    _unload(...args) {
        if (!this.enabled) {
            return;
        }

        return FunctionUtil.apply(this._childUnload, this, args);
    }

    async _addDelay(t1, delta = true) {
        if (this.minResponseTime === -1) {
            return;
        }

        if (!Number.isFinite(t1) || t1 <= 0) {
            return await Util.delay(this.minResponseTime);
        }

        const elapsed = delta ? t1 : Util.timeDelta(performance.now(), t1);

        if (elapsed < this.minResponseTime) {
            const delay = this.minResponseTime - elapsed;
            await Util.delay(delay);
        }
    }
}

export default Handler;
