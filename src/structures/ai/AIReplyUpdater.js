import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";

class AIReplyUpdater {
    static minInterval = 1.5 * Util.durationMillis.second;

    constructor(ctx, replace = false) {
        this.ctx = ctx;
        this.replace = replace;

        this.lastUpdate = 0;
        this.queue = Promise.resolve();

        this.pending = null;
        this.timer = null;

        this.closed = false;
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

    cancel() {
        clearTimeout(this.timer);

        this.timer = null;
        this.pending = null;
    }

    async close() {
        this.closed = true;
        this.cancel();

        await this.queue;
    }

    async finish(payload) {
        await this.close();
        return await this._edit(payload);
    }

    _flush() {
        const payload = this.pending;

        this.timer = null;
        this.pending = null;

        this.lastUpdate = Date.now();
        this.queue = this.queue
            .then(() => this._edit(payload))
            .catch(err => getLogger().warn("Could not update AI progress:", err));
    }

    async _edit(payload) {
        return await (this.ctx.isInteraction ? this.ctx.update(payload) : this.ctx.edit(payload));
    }
}

export default AIReplyUpdater;
