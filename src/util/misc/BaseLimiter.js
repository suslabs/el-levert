import TimedStore from "./TimedStore.js";

import Util from "../Util.js";
import TypeTester from "../TypeTester.js";
import ObjectUtil from "../ObjectUtil.js";
import FunctionUtil from "./FunctionUtil.js";

import UtilError from "../../errors/UtilError.js";

class BaseLimiter {
    static defaultKey = "default";

    static defaultValues = {
        sweepInterval: 0
    };

    static parseOptions(values, options, props) {
        if (TypeTester.isObject(Util.first(values))) {
            return { ...Util.first(values) };
        }

        options = { ...ObjectUtil.guaranteeObject(options) };

        for (const [i, prop] of props.entries()) {
            if (values[i] != null) {
                options[prop] = values[i];
            }
        }

        return options;
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        ObjectUtil.setValuesWithDefaults(
            this,
            options,
            this.constructor.defaultValues,
            key => key in this.constructor.defaultValues
        );

        this._store = new TimedStore({ ...options, sweepInterval: this.sweepInterval });
    }

    get size() {
        return this._store.size;
    }

    clear() {
        this._store.clear();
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

    prune(key, now) {
        if (typeof key === "number" && typeof now === "undefined") {
            now = key;
            key = null;
        }

        const time = typeof now === "number" ? now : Date.now();

        if (key != null) {
            const id = this.constructor._getId(key);
            this._pruneKey(id, time);
            return;
        }

        for (const id of this._store.keys(time)) {
            this._pruneKey(id, time);
        }
    }

    reset(key, now = Date.now()) {
        if (key == null) {
            this.clear();
            return true;
        }

        return this._store.delete(this.constructor._getId(key), now);
    }

    execute(key, func) {
        [key, func] = BaseLimiter._parseCallArgs(key, func, "Function must be provided to execute");
        return this._runGuarded(key, func, false);
    }

    wrap(key, func) {
        [key, func] = BaseLimiter._parseCallArgs(key, func, "Function must be provided to wrap");

        const _this = this;

        return function (...args) {
            return _this._runGuarded(key, () => func.apply(this, args), null);
        };
    }

    static _parseCallArgs(key, func, errorMsg) {
        if (typeof key === "function") {
            func = key;
            key = BaseLimiter.defaultKey;
        }

        FunctionUtil.requireFunction(func, UtilError, errorMsg);

        return [key, func];
    }

    static _getId(key) {
        return TypeTester.isObject(key) ? (key.id ?? key) : key;
    }

    _resolveArgs(key, now) {
        if (typeof key === "number" && typeof now === "undefined") {
            return [BaseLimiter.defaultKey, key];
        }

        const id = this.constructor._getId(key) ?? BaseLimiter.defaultKey,
            time = typeof now === "number" ? now : Date.now();

        return [id, time];
    }

    _runGuarded() {
        return false;
    }

    _pruneKey() {}
}

export default BaseLimiter;
