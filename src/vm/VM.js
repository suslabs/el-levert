import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

import VMError from "../errors/VMError.js";

class VM {
    static VMname = "vm";

    constructor(enabled, options) {
        if (!Util.nonemptyString(this.name)) {
            throw new VMError("VM must have a name");
        }

        FunctionUtil.requireFunction(this.runScript, VMError, "Child class must have a runScript function");

        this.enabled = enabled;

        options = ObjectUtil.guaranteeObject(options);
        this.options = options;

        FunctionUtil.wrapMethods(this, ["load", "unload", "runScript"]);
    }

    get name() {
        return ObjectUtil.resolveName(this.constructor);
    }

    _load(...args) {
        if (!this.enabled) {
            return;
        }

        return FunctionUtil.apply(this._childLoad, this, args);
    }

    _unload(...args) {
        if (!this.enabled) {
            return;
        }

        return FunctionUtil.apply(this._childUnload, this, args);
    }

    _runScript(code, ...args) {
        if (!this.enabled) {
            const msg = FunctionUtil.applyOr(this.getDisabledMessage, this, null, "VM is disabled");
            throw new VMError(msg);
        }

        return this._childRunScript.apply(this, [code].concat(args));
    }
}

export default VM;
