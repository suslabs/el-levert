import Tracker from "./Tracker.js";

import { getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class TimedTracker extends Tracker {
    constructor(sweepInterval = 0, options) {
        options = ObjectUtil.guaranteeObject(options);
        super(true, { ...options, ttl: options.ttl ?? sweepInterval, sweepInterval });
    }

    static _sweepFunc(itemName) {
        const cap = Util.capitalize(itemName);

        const func = function sweepItems() {
            return this.sweepItems();
        };

        return {
            propName: `_sweep${cap}s`,
            desc: { value: func }
        };
    }

    static _registerItemFuncs() {
        super._registerItemFuncs();

        if (Util.nonemptyString(this.itemName)) {
            this._registerFunc(this._sweepFunc, this.itemName);
        }
    }

    _onSweepError(err) {
        getLogger().error(`Error while sweeping ${this.constructor.itemName}s:`, err);
    }

    _onExpire(item) {
        if (typeof item.destroy !== "function") {
            return;
        }

        const onError = err => getLogger().error(`Error while destroying expired ${this.constructor.itemName}:`, err);

        try {
            return Util.maybeAsyncThen(item.destroy(true), null, onError);
        } catch (err) {
            onError(err);
        }
    }
}

export default TimedTracker;
