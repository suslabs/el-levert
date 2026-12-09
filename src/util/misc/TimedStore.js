import IntervalLoop from "./IntervalLoop.js";

import ArrayUtil from "../ArrayUtil.js";
import ObjectUtil from "../ObjectUtil.js";

class TimedStore {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const sweepInterval = options.sweepInterval ?? 0,
            enableSweep = options.enableSweep ?? true;

        this._ttl = options.ttl ?? 0;
        this._canExpire = options.canExpire;
        this._onExpire = options.onExpire;

        this._items = new Map();

        this._sweepLoop = null;

        if (enableSweep && sweepInterval > 0) {
            this._sweepLoop = new IntervalLoop(() => this.sweepItems(), sweepInterval, options.onSweepError);
            this._sweepLoop.start();
        }
    }

    get size() {
        return this._items.size;
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    *entries(now = Date.now()) {
        for (const [key, entry] of this._items) {
            if (this._isExpired(entry, now)) {
                this._items.delete(key);
                this._notifyExpired(key, entry);
                continue;
            }

            yield [key, entry.value];
        }
    }

    *keys(now) {
        for (const [key] of this.entries(now)) {
            yield key;
        }
    }

    *values(now) {
        for (const [, value] of this.entries(now)) {
            yield value;
        }
    }

    has(key, now = Date.now()) {
        return this._getEntry(key, now) !== null;
    }

    get(key, now = Date.now()) {
        return this._getEntry(key, now)?.value;
    }

    set(key, value, ttl = this._ttl, now = Date.now()) {
        this._items.set(key, { value, expiresAt: TimedStore._getExpiresAt(ttl, now) });
        return this;
    }

    touch(key, ttl = this._ttl, now = Date.now()) {
        const entry = this._getEntry(key, now);

        if (entry === null) {
            return false;
        }

        entry.expiresAt = TimedStore._getExpiresAt(ttl, now);
        return true;
    }

    delete(key, now = Date.now()) {
        return this._getEntry(key, now) !== null && this._items.delete(key);
    }

    clear() {
        this._items.clear();
    }

    sweepItems(now = Date.now()) {
        const expired = [];

        for (const [key, entry] of this._items) {
            if (this._isExpired(entry, now)) {
                this._items.delete(key);
                expired.push([key, entry]);
            }
        }

        return ArrayUtil.maybeAsyncForEach(expired, ([key, entry]) => this._notifyExpired(key, entry));
    }

    destroy() {
        this._sweepLoop?.stop();
        this.clear();
    }

    static _getExpiresAt(ttl, now) {
        return ttl > 0 ? now + ttl : null;
    }

    _isExpired(entry, now) {
        if (entry.expiresAt === null || entry.expiresAt > now) {
            return false;
        }

        return typeof this._canExpire !== "function" || this._canExpire(entry.value);
    }

    _notifyExpired(key, entry) {
        if (typeof this._onExpire === "function") {
            return this._onExpire(entry.value, key);
        }
    }

    _getEntry(key, now) {
        const entry = this._items.get(key);

        if (typeof entry === "undefined") {
            return null;
        } else if (this._isExpired(entry, now)) {
            this._items.delete(key);
            this._notifyExpired(key, entry);
            return null;
        }

        return entry;
    }
}

export default TimedStore;
