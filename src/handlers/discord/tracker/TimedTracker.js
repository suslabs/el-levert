import Tracker from "./Tracker.js";
import TimedStore from "../../../util/misc/TimedStore.js";

import { getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class TimedTracker extends Tracker {
    constructor(sweepInterval = 0, options) {
        options = ObjectUtil.guaranteeObject(options);

        super(
            true,
            new TimedStore({
                ...options,
                ttl: options.ttl ?? sweepInterval,
                sweepInterval,
                onExpire: item => this._onExpire(item),
                onSweepError: err => this._onSweepError(err)
            })
        );
    }

    refreshItem(item) {
        if (!this.enableTracking) {
            return false;
        }

        const id = this.constructor._getId(item),
            timeout = TypeTester.isObject(item) ? item.timeout : undefined;

        return this._store.touch(id, timeout);
    }

    sweepItems(now) {
        return this._store.sweepItems(now);
    }

    start() {
        this._store.start();
    }

    stop() {
        this._store.stop();
    }

    destroy() {
        this._store.destroy();
    }

    _storeItem(id, item) {
        this._store.set(id, item, item.timeout, item.timestamp);
    }

    _onSweepError(err) {
        getLogger().error(`Error while sweeping ${this.constructor.itemName}s:`, err);
    }

    _onExpire(item) {
        if (typeof item.destroy !== "function") {
            return;
        }

        const onError = err => getLogger().error(`Error while destroying expired ${this.constructor.itemName}:`, err);

        return Util.maybeAsyncThen(() => item.destroy(true), null, onError);
    }
}

export default TimedTracker;
