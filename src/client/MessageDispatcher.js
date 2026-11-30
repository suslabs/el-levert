import Util from "../util/Util.js";

class MessageDispatcher {
    static maxEditAge = 2 * Util.durationMillis.minute;
    static maxEditDelay = 10 * Util.durationMillis.second;

    constructor(client) {
        this.client = client;

        this._pending = new Map();
    }

    shouldProcess(msg) {
        if (this.client.isBridgeBot(msg.author.id)) {
            return true;
        }

        return !msg.author.bot;
    }

    shouldProcessEdit(oldMsg, newMsg, receivedAt = Date.now()) {
        if (!newMsg.editedTimestamp) {
            return false;
        }

        if (receivedAt - newMsg.createdTimestamp > MessageDispatcher.maxEditAge) {
            return false;
        } else if (receivedAt - newMsg.editedTimestamp > MessageDispatcher.maxEditDelay) {
            return false;
        } else if (!oldMsg.partial && oldMsg.content === newMsg.content) {
            return false;
        }

        return true;
    }

    async processCreate(msg) {
        if (this.shouldProcess(msg)) {
            await this._enqueue("execute", msg);
        }
    }

    async processDelete(msg) {
        if (this.shouldProcess(msg)) {
            await this._enqueue("delete", msg);
        }
    }

    async processEdit(oldMsg, newMsg) {
        const receivedAt = Date.now();

        if (newMsg.partial) {
            await this._enqueue("resubmit", newMsg, () => this._fetchEdit(oldMsg, newMsg, receivedAt));
        } else if (this.shouldProcessEdit(oldMsg, newMsg, receivedAt) && this.shouldProcess(newMsg)) {
            await this._enqueue("resubmit", newMsg);
        }
    }

    async _fetchEdit(oldMsg, newMsg, receivedAt) {
        let fetched;

        try {
            fetched = await newMsg.fetch();
        } catch {
            return null;
        }

        return this.shouldProcessEdit(oldMsg, fetched, receivedAt) && this.shouldProcess(fetched) ? fetched : null;
    }

    _enqueue(action, msg, prepare = null) {
        const { id } = msg;

        const current = this._pending.get(id);

        if (current?.deleted) {
            return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
            const event = { action, msg, prepare, resolve, reject };

            if (typeof current === "undefined") {
                const lane = { events: [event], deleted: action === "delete" };
                this._pending.set(id, lane);
                void this._drain(id, lane);
                return;
            }

            if (action === "delete") {
                current.deleted = true;

                for (const pending of current.events.splice(0)) {
                    pending.resolve();
                }
            } else if (action === "resubmit" && prepare === null) {
                while (Util.last(current.events)?.action === "resubmit") {
                    current.events.pop().resolve();
                }
            }

            current.events.push(event);
        });
    }

    async _drain(id, lane) {
        while (!Util.empty(lane.events)) {
            const event = lane.events.shift();

            if (event.action === "resubmit") {
                const edits = [event];

                while (Util.first(lane.events)?.action === "resubmit") {
                    edits.push(lane.events.shift());
                }

                await this._dispatchEdits(lane, edits);
            } else {
                try {
                    await this._dispatch(event.action, event.msg);
                    event.resolve();
                } catch (err) {
                    event.reject(err);
                }
            }
        }

        this._pending.delete(id);
    }

    async _dispatchEdits(lane, edits) {
        for (let i = edits.length - 1; i >= 0 && !lane.deleted; i--) {
            const event = edits[i];

            try {
                const msg = event.prepare === null ? event.msg : await event.prepare();

                if (msg !== null && !lane.deleted) {
                    await this._dispatch(event.action, msg);
                    break;
                }
            } catch (err) {
                event.reject(err);
                break;
            }
        }

        for (const event of edits) {
            event.resolve();
        }
    }

    async _dispatch(action, msg) {
        for (const handler of this.client.handlerList) {
            if (handler.handlesMessages && (await handler[action](msg))) {
                break;
            }
        }
    }
}

export default MessageDispatcher;
