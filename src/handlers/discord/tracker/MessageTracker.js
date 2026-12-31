import Tracker from "./Tracker.js";

import { getLogger } from "../../../client/clientInstance.js";

import Util from "../../../util/Util.js";

class MessageTracker extends Tracker {
    static defaultTrackLimit = 50;

    constructor(trackLimit = MessageTracker.defaultTrackLimit) {
        super(trackLimit > 0);

        this.trackLimit = trackLimit;
    }

    async deleteWithCallback(triggerMsg, itemName, callback) {
        const funcName = `delete${Util.capitalize(itemName)}`,
            items = this[funcName](triggerMsg);

        if (items == null || Util.empty(items)) {
            return false;
        }

        const triggerId = this.constructor._getId(triggerMsg);

        if (Util.single(items)) {
            const item = Util.first(items);

            try {
                await callback(item);
            } catch (err) {
                getLogger().error(`Could not delete ${itemName} for message: ${triggerId}`, err);
            }
        } else {
            const listName = this.constructor.listNames[itemName];

            await Promise.all(
                items.map(async item => {
                    try {
                        await callback(item);
                    } catch (err) {
                        getLogger().error(`Could not delete ${listName} for message: ${triggerId}`, err);
                    }
                })
            );
        }

        return true;
    }

    _storeItem(id, item) {
        if (!this._store.has(id)) {
            this._pruneOldData();
        }

        super._storeItem(id, item);
    }

    _pruneOldData() {
        while (this.size >= this.trackLimit) {
            const oldest = this.keys().next().value;
            this.removeItem(oldest);
        }
    }
}

export default MessageTracker;
