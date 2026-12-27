import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

class ReplyUpdater {
    static minInterval = 1.5 * Util.durationMillis.second;

    constructor(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        const replace = options.replace ?? false;

        const minInterval = Math.max(0, options.minInterval ?? ReplyUpdater.minInterval),
            label = options.label ?? "progress";

        this.ctx = ctx;
        this.replace = replace;

        this.minInterval = minInterval;
        this.label = label;

        this.closed = false;

        this.queue = Promise.resolve();

        this.lastUpdate = 0;
        this.pending = null;
        this.timer = null;
    }

    async start(publish) {
        await (this.replace ? this.ctx.deferUpdate() : this.ctx.deferReply());

        const msg = await publish();
        this.lastUpdate = Date.now();
        return msg;
    }

    update(source, options) {
        if (this.closed) {
            return;
        }

        options = ObjectUtil.guaranteeObject(options);

        this.pending = source;

        if (options.immediate === true) {
            clearTimeout(this.timer);
            this._flush();
            return;
        }

        if (this.timer !== null) {
            return;
        }

        const elapsed = Util.timeDelta(Date.now(), this.lastUpdate),
            delay = Math.max(this.minInterval - elapsed, 0);

        this.timer = setTimeout(() => this._flush(), delay);
    }

    close() {
        this.closed = true;
        clearTimeout(this.timer);

        this.timer = null;
        this.pending = null;
    }

    async finish(source, ctx = this.ctx) {
        this.close();

        await this.queue;

        const payload = FunctionUtil.callOr(source, source);
        return await this._edit(payload, ctx);
    }

    _flush() {
        const source = this.pending;

        this.timer = null;
        this.pending = null;

        this.lastUpdate = Date.now();
        this.queue = this.queue
            .then(() => {
                if (this.closed) {
                    return;
                }

                const payload = FunctionUtil.callOr(source, source);
                return this._edit(payload, this.ctx);
            })
            .catch(err => getLogger().warn(`Could not update ${this.label}:`, err));
    }

    async _edit(payload, ctx) {
        return await (ctx.isInteraction ? ctx.update(payload) : ctx.edit(payload));
    }
}

export default ReplyUpdater;
