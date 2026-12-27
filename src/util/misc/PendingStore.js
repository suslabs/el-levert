import ObjectUtil from "../ObjectUtil.js";
import FunctionUtil from "./FunctionUtil.js";

class PendingStore {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        this._onClear = FunctionUtil.guaranteeFunction(options.onClear, null);
        this._items = new Map();
    }

    get size() {
        return this._items.size;
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    entries() {
        return this._items.entries();
    }

    keys() {
        return this._items.keys();
    }

    values() {
        return this._items.values();
    }

    has(key) {
        return this._items.has(key);
    }

    get(key) {
        return this._items.get(key);
    }

    set(key, value) {
        this._items.set(key, value);
        return this;
    }

    take(key) {
        const value = this._items.get(key);

        if (typeof value === "undefined") {
            return null;
        }

        this._items.delete(key);
        return value;
    }

    delete(key) {
        return this._items.delete(key);
    }

    clear(onClear = this._onClear) {
        if (typeof onClear !== "function") {
            this._items.clear();
            return;
        }

        const entries = [...this._items.entries()];
        this._items.clear();

        for (const [key, value] of entries) {
            onClear(value, key);
        }
    }
}

export default PendingStore;
