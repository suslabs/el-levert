import PoolError from "../../errors/PoolError.js";
import PoolTimeoutError from "../../errors/PoolTimeoutError.js";

class PoolRequest {
    constructor(ttl = null, onTimeout = null) {
        this._state = "pending";
        this._creationTime = Date.now();

        this._timeout = null;
        this._onTimeout = onTimeout;

        this._promise = new Promise((resolve, reject) => {
            this._resolve = resolve;
            this._reject = reject;
        });

        if (ttl !== null) {
            this.setTimeout(ttl);
        }
    }

    get state() {
        return this._state;
    }

    get pending() {
        return this._state === "pending";
    }

    get promise() {
        return this._promise;
    }

    setTimeout(delay) {
        if (!this.pending) {
            return;
        }

        if (!Number.isInteger(delay) || delay <= 0) {
            throw new PoolError("Acquire timeout must be a positive integer");
        }

        this.removeTimeout();

        const age = Date.now() - this._creationTime;
        this._timeout = setTimeout(() => this._fireTimeout(), Math.max(delay - age, 0));
    }

    removeTimeout() {
        if (this._timeout === null) {
            return;
        }

        clearTimeout(this._timeout);
        this._timeout = null;
    }

    resolve(value) {
        if (!this.pending) {
            return;
        }

        this._state = "fulfilled";

        this.removeTimeout();
        this._resolve(value);
    }

    reject(reason) {
        if (!this.pending) {
            return;
        }

        this._state = "rejected";

        this.removeTimeout();
        this._reject(reason);
    }

    _fireTimeout() {
        this._onTimeout?.(this);
        this.reject(new PoolTimeoutError("Resource request timed out"));
    }
}

export default PoolRequest;
