import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

import ManagerError from "../errors/ManagerError.js";

class Manager {
    constructor(enabled = true, options) {
        if (!Util.nonemptyString(this.name)) {
            throw new ManagerError("Manager must have a name");
        }

        FunctionUtil.requireFunction(this.load, ManagerError, "Child class must have a load function");

        this.enabled = enabled;

        options = ObjectUtil.guaranteeObject(options);
        this.options = options;

        FunctionUtil.wrapMethods(this, ["load", "unload"]);
    }

    get name() {
        return ObjectUtil.resolveName(this.constructor);
    }

    _load(...args) {
        if (!this.enabled) {
            return;
        }

        return this._childLoad.apply(this, args);
    }

    _unload(...args) {
        if (!this.enabled) {
            return;
        }

        return FunctionUtil.apply(this._childUnload, this, args);
    }
}

export default Manager;
