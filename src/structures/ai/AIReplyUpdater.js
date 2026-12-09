import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";

class AIReplyUpdater {
    static minInterval = 1.5 * Util.durationMillis.second;

    constructor(ctx, replace = false) {
        this.ctx = ctx;
        this.replace = replace;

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

    update(payload) {
        if (this.closed) {
            return;
        }

        this.pending = payload;

        if (this.timer !== null) {
            return;
        }

        const elapsed = Util.timeDelta(Date.now(), this.lastUpdate),
            delay = Math.max(AIReplyUpdater.minInterval - elapsed, 0);

        this.timer = setTimeout(() => this._flush(), delay);
    }

    async finish(payload, ctx = this.ctx) {
        this.closed = true;
        clearTimeout(this.timer);

        this.timer = null;
        this.pending = null;

        await this.queue;
        return await this._edit(payload, ctx);
    }

    _flush() {
        const payload = this.pending;

        this.timer = null;
        this.pending = null;

        this.lastUpdate = Date.now();
        this.queue = this.queue
            .then(() => this._edit(payload, this.ctx))
            .catch(err => getLogger().warn("Could not update AI progress:", err));
    }

    async _edit(payload, ctx) {
        return await (ctx.isInteraction ? ctx.update(payload) : ctx.edit(payload));
    }
}

export default AIReplyUpdater;
