import BaseLimiter from "./BaseLimiter.js";

import Util from "../Util.js";
import TypeTester from "../TypeTester.js";

function releaseUnrestricted() {}

class QuotaLimiter extends BaseLimiter {
    static defaultValues = {
        fallbackDelay: Util.durationMillis.second,
        maxFallbackDelay: Util.durationMillis.minute,
        sweepInterval: 0
    };

    constructor(fallbackDelay, maxFallbackDelay, options) {
        options = BaseLimiter.parseOptions([fallbackDelay, maxFallbackDelay], options, [
            "fallbackDelay",
            "maxFallbackDelay"
        ]);

        super({ ...options, canExpire: item => !item.probing });
    }

    getState(key, now) {
        const [id, time] = this._resolveArgs(key, now);
        return this._store.get(id, time) ?? null;
    }

    getActive(key, now) {
        const item = this.getState(key, now);

        if (item === null || item.until <= (typeof now === "number" ? now : Date.now())) {
            return null;
        }

        return item;
    }

    getStrictestActive(keys, now) {
        const time = typeof now === "number" ? now : Date.now(),
            ids = Array.isArray(keys) ? keys : [keys];

        return ids.reduce((strictest, key) => {
            const active = this.getActive(key, time);
            return active !== null && (strictest === null || active.until > strictest.until) ? active : strictest;
        }, null);
    }

    getTimeToReset(key, now) {
        const [id, time] = this._resolveArgs(key, now),
            item = this._store.get(id, time) ?? null;

        if (item === null) {
            return 0;
        }

        return Util.getRemainingTime(item.until, -1, null, time);
    }

    isLimited(key, now) {
        return this.getActive(key, now) !== null;
    }

    canRequest(key, now) {
        const [id, time] = this._resolveArgs(key, now),
            item = this._store.get(id, time) ?? null;

        return item === null || (item.until <= time && !item.probing);
    }

    limit(key, delay = null, data = null, now = Date.now()) {
        const id = this.constructor._getId(key) ?? BaseLimiter.defaultKey,
            current = this._store.get(id, now) ?? null;

        const remaining = current === null ? 0 : Util.getRemainingTime(current.until, -1, null, now);

        if (!Number.isFinite(delay) || delay <= 0) {
            delay = null;
        }

        if (remaining > 0 && (delay === null || delay <= remaining)) {
            return remaining;
        }

        const hits = (current?.hits ?? 0) + (remaining > 0 ? 0 : 1),
            resolvedDelay = delay ?? this._getBackoffDelay(hits);

        if (resolvedDelay <= 0) {
            if (remaining <= 0 && current !== null) {
                this._store.delete(id, now);
            }

            return 0;
        }

        const extra = TypeTester.isObject(data) ? data : null,
            grace = this._getBackoffDelay(hits);

        this._store.set(
            id,
            { ...extra, hits, until: Util.createDeadline(resolvedDelay, now), probing: false },
            resolvedDelay + grace,
            now
        );

        return resolvedDelay;
    }

    acquire(key, now) {
        const [id, time] = this._resolveArgs(key, now),
            item = this._store.get(id, time) ?? null;

        if (item === null) {
            return releaseUnrestricted;
        } else if (item.until > time || item.probing) {
            return null;
        }

        item.probing = true;
        let released = false;

        return (recovered = false, ...args) => {
            if (released) {
                return;
            }

            released = true;
            item.probing = false;

            if (this._store.get(id, now) === item && this._canClear(item, recovered, ...args)) {
                this._store.delete(id, now);
            }
        };
    }

    acquireAll(keys, now) {
        const time = typeof now === "number" ? now : Date.now(),
            ids = Array.isArray(keys) ? keys : [keys];

        if (!ids.every(key => this.canRequest(key, time))) {
            return null;
        }

        const releases = ids.map(key => this.acquire(key, time));

        return (recovered = false, ...args) => {
            for (const release of releases) {
                release(recovered, ...args);
            }
        };
    }

    _getBackoffDelay(hits) {
        if (this.fallbackDelay <= 0) {
            return 0;
        }

        const delay = this.fallbackDelay * 2 ** (hits - 1);

        if (this.maxFallbackDelay === -1) {
            return delay;
        }

        return Math.min(delay, this.maxFallbackDelay);
    }

    _canClear(item, recovered) {
        return Boolean(recovered);
    }

    _runGuarded(key, func, blockedValue) {
        const release = this.acquire(key);

        if (release === null) {
            return blockedValue;
        }

        try {
            const res = func();

            if (TypeTester.isPromise(res)) {
                return res.then(
                    val => {
                        release(true);
                        return val;
                    },
                    err => {
                        release(false);
                        throw err;
                    }
                );
            }

            release(true);
            return res;
        } catch (err) {
            release(false);
            throw err;
        }
    }

    _pruneKey(id, now) {
        const item = this._store.get(id, now) ?? null;

        if (item === null || item.probing || item.until > now) {
            return;
        }

        this._store.delete(id, now);
    }
}

export default QuotaLimiter;
