import ObjectUtil from "../ObjectUtil.js";
import FunctionUtil from "./FunctionUtil.js";

import UtilError from "../../errors/UtilError.js";

class SharedResource {
    constructor(create, options) {
        FunctionUtil.requireFunction(create, UtilError, "Shared resource factory must be a function");

        options = ObjectUtil.guaranteeObject(options);

        if (typeof options.destroy !== "undefined") {
            FunctionUtil.requireFunction(options.destroy, UtilError, "Shared resource destroy hook must be a function");
        }

        this._create = create;
        this._destroy = options.destroy ?? null;

        this._owners = new Set();
        this._value = null;
        this._initialized = false;
    }

    get size() {
        return this._owners.size;
    }

    get initialized() {
        return this._initialized;
    }

    has(owner) {
        return this._owners.has(owner);
    }

    get() {
        if (!this._initialized) {
            this._value = this._create();
            this._initialized = true;
        }

        return this._value;
    }

    set(value) {
        if (this._value != null && this._value !== value) {
            this._destroy?.(this._value);
        }

        this._value = value;
        this._initialized = true;
    }

    acquire(owner) {
        this._owners.add(owner);
        return this.get();
    }

    release(owner) {
        if (!this._owners.delete(owner)) {
            return false;
        }

        if (this._owners.size === 0) {
            this.reset();
        }

        return true;
    }

    reset() {
        this._owners.clear();

        const value = this._value;

        this._value = null;
        this._initialized = false;

        if (value != null) {
            this._destroy?.(value);
        }
    }
}

export default SharedResource;
