import Util from "../Util.js";
import TypeTester from "../TypeTester.js";
import BaseLimiter from "./BaseLimiter.js";

function releaseUnrestricted() {}

class QuotaLimiter extends BaseLimiter {
    static defaultValues = {
        fallbackDelay: 1 / Util.durationSeconds.milli,
        maxFallbackDelay: Util.durationSeconds.minute / Util.durationSeconds.milli,
        sweepInterval: 0
    };

    constructor(fallbackDelay, maxFallbackDelay, options) {
        super(
            BaseLimiter.parseOptions([fallbackDelay, maxFallbackDelay], options, ["fallbackDelay", "maxFallbackDelay"])
        );
    }

    getActive(key, now) {
        const [id, time] = this._resolveArgs(key, now),
            item = this.findItem(id, time);

        if (item === null || item.until <= time) {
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
            item = this.findItem(id, time);

        if (item === null) {
            return 0;
        }

        return Math.max(0, item.until - time);
    }

    isLimited(key, now) {
        return this.getActive(key, now) !== null;
    }

    canRequest(key, now) {
        const [id, time] = this._resolveArgs(key, now),
            item = this.findItem(id, time);

        return item === null || (item.until <= time && !item.probing);
    }

    limit(key, delay = null, data = null, now = Date.now()) {
        const id = this.constructor._getId(key) ?? BaseLimiter.defaultKey,
            current = this.findItem(id, now);

        const remaining = current ? current.until - now : 0;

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
                this.removeItem(id, now);
            }

            return 0;
        }

        const extra = TypeTester.isObject(data) ? data : null,
            grace = this._getBackoffDelay(hits);

        this.setItem(id, { ...extra, hits, until: now + resolvedDelay, probing: false }, resolvedDelay + grace, now);
        return resolvedDelay;
    }

    acquire(key, now) {
        const [id, time] = this._resolveArgs(key, now),
            item = this.findItem(id, time);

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

            if (this.findItem(id, now) === item && this._canClear(item, recovered, ...args)) {
                this.removeItem(id, now);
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

    _isExpired(id, entry, now) {
        if (entry.value.probing) {
            return false;
        }

        return super._isExpired(id, entry, now);
    }

    _pruneKey(id, now) {
        const item = this.findItem(id, now);

        if (item === null || item.probing || item.until > now) {
            return;
        }

        this.removeItem(id, now);
    }
}

export default QuotaLimiter;
