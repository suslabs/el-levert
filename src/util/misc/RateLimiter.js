import BaseLimiter from "./BaseLimiter.js";

import Util from "../Util.js";

class RateLimiter extends BaseLimiter {
    static defaultValues = {
        maxRequests: Infinity,
        window: Util.durationMillis.second,
        sweepInterval: 0
    };

    constructor(maxRequests, window, options) {
        options = BaseLimiter.parseOptions([maxRequests, window], options, ["maxRequests", "window"]);

        const maxReq = options.maxRequests ?? RateLimiter.defaultValues.maxRequests,
            win = options.window ?? RateLimiter.defaultValues.window,
            unlimited = maxReq === -1 || win <= 0;

        if (unlimited) {
            options.enableSweep = false;
        }

        super(options);

        this.unlimited = unlimited;
    }

    get remaining() {
        return this.getRemaining(BaseLimiter.defaultKey);
    }

    get count() {
        return this.getCount(BaseLimiter.defaultKey);
    }

    getRemaining(key, now) {
        if (this.unlimited) {
            return -1;
        }

        const [id, time] = this._resolveArgs(key, now),
            bucket = this._pruneKey(id, time);

        const count = bucket?.length ?? 0;
        return Math.max(0, this.maxRequests - count);
    }

    getCount(key, now) {
        if (this.unlimited) {
            return 0;
        }

        const [id, time] = this._resolveArgs(key, now),
            bucket = this._pruneKey(id, time);

        return bucket?.length ?? 0;
    }

    getTimeToReset(key, now) {
        if (this.unlimited) {
            return 0;
        }

        const [id, time] = this._resolveArgs(key, now),
            bucket = this._pruneKey(id, time);

        if (bucket === null || bucket.length < this.maxRequests) {
            return 0;
        }

        const oldest = Util.first(bucket),
            expiresAt = Util.createDeadline(this.window, oldest);

        return expiresAt === null ? 0 : Util.getRemainingTime(expiresAt, -1, null, time);
    }

    canRequest(key, now) {
        if (this.unlimited) {
            return true;
        }

        const [id, time] = this._resolveArgs(key, now),
            bucket = this._pruneKey(id, time);

        const count = bucket?.length ?? 0;
        return count < this.maxRequests;
    }

    check(key, now) {
        if (this.unlimited) {
            return true;
        }

        const [id, time] = this._resolveArgs(key, now);
        let bucket = this._pruneKey(id, time);

        if (bucket === null) {
            bucket = [];
        }

        if (bucket.length >= this.maxRequests) {
            return false;
        }

        bucket.push(time);
        this._store.set(id, bucket, this.window, time);

        return true;
    }

    _runGuarded(key, func, blockedValue) {
        return this.check(key) ? func() : blockedValue;
    }

    _pruneKey(id, now) {
        const bucket = this._store.get(id, now);

        if (typeof bucket === "undefined") {
            return null;
        }

        const threshold = now - this.window,
            filtered = bucket.filter(t => t > threshold);

        if (Util.empty(filtered)) {
            this._store.delete(id, now);
            return null;
        }

        if (filtered.length !== bucket.length) {
            this._store.set(id, filtered, this.window, Util.last(filtered));
        }

        return filtered;
    }
}

export default RateLimiter;
