import ivm from "isolated-vm";
const { ExternalCopy } = ivm;

import globalNames from "./globalNames.json" assert { type: "json" };

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import ArrayUtil from "../../../util/ArrayUtil.js";

import VMError from "../../../errors/VMError.js";

class VMObjectRegistry {
    constructor() {
        this.objects = [];
    }

    async create(context) {
        this.context = context;
        this.global = context.global;

        await this.global.set("global", this.global.derefInto());
    }

    async set(name, _class, params = [], targetProp) {
        if (!Util.nonemptyString(name)) {
            throw new VMError("No object name provided");
        } else if (this._findObject(name) !== -1) {
            throw new VMError(`Object ${name} already exists`, name);
        }

        let obj, targetObj;

        if (TypeTester.isClass(_class)) {
            obj = new _class(...params);
            targetObj = targetProp == null || targetProp === "this" ? obj : obj[targetProp];
        } else {
            obj = _class;
            targetProp = Array.isArray(params) ? "this" : params;

            if (obj == null) {
                throw new VMError(`No data provided for object: ${name}`, { object: name });
            }

            targetObj = targetProp === "this" ? obj : obj[targetProp];
        }

        if (typeof targetObj === "undefined") {
            throw new VMError(`Invalid target property "${targetProp}" on object: ${name}`, {
                object: name,
                targetProp
            });
        }

        const vmName = globalNames[name];

        if (typeof vmName === "undefined") {
            throw new VMError(`Unknown global object: ${name}`, { global: name });
        }

        const vmObj = new ExternalCopy(targetObj);

        try {
            await this.global.set(vmName, vmObj.copyInto({ release: true }));
        } catch (err) {
            try {
                vmObj.release();
            } catch {}

            throw err;
        }

        this[name] = obj;
        this.objects.push({ name, vmName });
    }

    delete(name, errorIfNotFound = true) {
        if (!Util.nonemptyString(name)) {
            throw new VMError("No object name provided");
        }

        const idx = this._findObject(name);

        if (idx === -1) {
            if (errorIfNotFound) {
                throw new VMError(`Object ${name} not found`, name);
            }

            return null;
        }

        const obj = this.objects[idx];
        this._disposeObject(obj);

        this.objects.splice(idx, 1);
        return obj;
    }

    dispose() {
        ArrayUtil.wipeArray(this.objects, obj => this._disposeObject(obj));

        delete this.global;
        delete this.context;
    }

    _findObject(name) {
        return this.objects.findIndex(obj => obj.name === name);
    }

    _disposeObject(obj) {
        delete this[obj.name];

        if (typeof this.global !== "undefined") {
            try {
                this.global.deleteSync(obj.vmName);
            } catch {}
        }
    }
}

export default VMObjectRegistry;
