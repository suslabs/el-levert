import TypeTester from "../TypeTester.js";
import ArrayUtil from "../ArrayUtil.js";
import ObjectUtil from "../ObjectUtil.js";
import IntervalLoop from "./IntervalLoop.js";

function shouldEnableSweep(options, sweepInterval) {
    return (options.enableSweep ?? true) && sweepInterval > 0;
}

class TimedStore {
    static from(data, nullable = false, ...args) {
        if (nullable && data === null) {
            return null;
        }

        return data instanceof this ? data : new this(data, ...args);
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        this._items = new Map();

        this.ttl = options.ttl ?? 0;
        this.sweepInterval = options.sweepInterval ?? 0;
        this.enableSweep = shouldEnableSweep(options, this.sweepInterval);

        this._childSweepItems = this.sweepItems;
        this.sweepItems = this._sweepItems.bind(this);

        let loop = null;

        if (this.enableSweep) {
            loop = new IntervalLoop(
                () => this.sweepItems(),
                this.sweepInterval,
                err => this._onSweepError(err)
            );

            loop.start();
        }

        this._sweepLoop = loop;
    }

    get size() {
        return this._items.size;
    }

    *entries(now = Date.now()) {
        for (const [id, entry] of this._items) {
            if (this._isExpired(id, entry, now, false)) {
                this._items.delete(id);
                this._onExpire(entry.value, id);
                continue;
            }

            yield [id, entry.value];
        }
    }

    *keys(now = Date.now()) {
        for (const [id] of this.entries(now)) {
            yield id;
        }
    }

    *values(now = Date.now()) {
        for (const [, value] of this.entries(now)) {
            yield value;
        }
    }

    has(key, now = Date.now()) {
        return this.findItem(key, now) !== null;
    }

    hasItem(key, now = Date.now()) {
        return this.has(key, now);
    }

    findItem(key, now = Date.now()) {
        const entry = this._getEntry(key, now);
        return entry === null ? null : entry.value;
    }

    getItem(key, now = Date.now()) {
        return this.findItem(key, now);
    }

    setItem(key, value, ttl = this.ttl, now = Date.now()) {
        const id = this.constructor._getId(key);

        if (id == null) {
            return false;
        }

        this._items.set(id, {
            value,
            expiresAt: TimedStore._getExpiresAt(ttl, now)
        });

        return true;
    }

    touch(key, ttl = this.ttl, now = Date.now()) {
        const entry = this._getEntry(key, now);

        if (entry === null) {
            return false;
        }

        entry.expiresAt = TimedStore._getExpiresAt(ttl, now);
        return true;
    }

    removeItem(key, now = Date.now()) {
        const id = this.constructor._getId(key);

        if (id == null) {
            return null;
        }

        const entry = this._items.get(id);

        if (typeof entry === "undefined") {
            return null;
        }

        this._items.delete(id);

        if (this._isExpired(id, entry, now, false)) {
            this._onExpire(entry.value, id);
            return null;
        }

        return entry.value;
    }

    sweepItems(now = Date.now()) {
        const expired = [];

        for (const [id, entry] of this._items) {
            if (this._isExpired(id, entry, now, true)) {
                this._items.delete(id);
                expired.push([id, entry]);
            }
        }

        return ArrayUtil.maybeAsyncForEach(expired, ([id, entry]) => this._onExpire(entry.value, id));
    }

    clear() {
        this._items.clear();
        return true;
    }

    clearItems() {
        return this.clear();
    }

    destroy() {
        const stopped = this._sweepLoop?.stop();

        if (TypeTester.isPromise(stopped)) {
            return stopped.finally(() => this.clear());
        }

        this.clear();
        return stopped;
    }

    static _getId(target) {
        if (TypeTester.isObject(target)) {
            return target.id ?? target;
        }

        return target;
    }

    static _getExpiresAt(ttl, now) {
        return ttl > 0 ? now + ttl : null;
    }

    _getEntry(key, now = Date.now()) {
        const id = this.constructor._getId(key);

        if (id == null) {
            return null;
        }

        const entry = this._items.get(id);

        if (typeof entry === "undefined") {
            return null;
        }

        if (this._isExpired(id, entry, now, false)) {
            this._items.delete(id);
            this._onExpire(entry.value, id);
            return null;
        }

        return entry;
    }

    _isExpired(id, entry, now) {
        return entry.expiresAt !== null && entry.expiresAt <= now;
    }

    _onExpire() {}

    _onSweepError() {}

    _sweepItems(...args) {
        if (!this.enableSweep) {
            return;
        }

        if (typeof this._childSweepItems === "function") {
            return this._childSweepItems.apply(this, args);
        }
    }
}

export default TimedStore;
