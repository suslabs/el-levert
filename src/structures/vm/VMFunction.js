import BaseStructure from "../BaseStructure.js";

import { FuncTypes, ExecutionTypes } from "./FuncTypes.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import getRegisterCode from "../../util/vm/getRegisterCode.js";
import VMUtil from "../../util/vm/VMUtil.js";
import TypeTester from "../../util/TypeTester.js";

import VMError from "../../errors/VMError.js";
import ExitError from "../../vm/isolated-vm/functionErrors/ExitError.js";

class VMFunction extends BaseStructure {
    static defaultValues = {
        singleContext: true,
        parent: "",
        type: FuncTypes.regular,
        execution: ExecutionTypes.bot,
        exits: false,
        errorClass: ExitError,
        binds: [],
        otherRefs: []
    };

    static pathPrefix = "path:";
    static optionalPathPrefix = "path?:";

    static registerOptions = {
        arguments: {
            reference: true
        }
    };

    static callOptions = {
        arguments: {
            copy: true
        }
    };

    constructor(options, propertyMap) {
        options = ObjectUtil.guaranteeObject(options);

        if (typeof options.name !== "string") {
            throw new VMError("VM function must have a name");
        } else if (typeof options.ref === "undefined") {
            throw new VMError("VM function must have a reference function");
        }

        super(options);

        this.type = TypeTester.normalizeEnum(this.type, FuncTypes, "function type", VMError, {
            message: value => "Invalid function type provided: " + value
        });

        switch (this.execution) {
            case ExecutionTypes.bot:
                this._stringFunc = false;

                if (!Util.empty(this.otherRefs)) {
                    throw new VMError("Other refs are only allowed for script functions", this.otherRefs);
                }

                break;
            case ExecutionTypes.script:
                this._stringFunc = true;
                break;
            default:
                throw new VMError("Invalid execution type provided: " + this.execution, this.execution);
        }

        if (this.singleContext) {
            this.ref = this._getRefFunc(propertyMap);
            this.otherRefs = this._getOtherRefs(propertyMap, this.context);
            this._resolved = true;

            this.takesContext = this._takesContext();
            this.registered = false;
        } else {
            this._getRegisterCode();
            this._resolved = false;
        }
    }

    async register(evalContext, propertyMap) {
        if (this.singleContext && this.registered) {
            throw new VMError("VM function has already been registered", this.name);
        }

        evalContext = this.context ?? evalContext;
        propertyMap = this.propertyMap ?? propertyMap;

        const code = this._getRegisterCode(),
            vmContext = evalContext.context;

        let ref = this._stringFunc ? null : this._getRefFunc(propertyMap),
            otherRefs = this._getOtherRefs(propertyMap, evalContext);

        if (this._takesContext(ref)) {
            ref = FunctionUtil.bindArgs(ref, evalContext);
        }

        const evalRefs = [ref].concat(otherRefs).filter(Boolean).map(VMFunction._wrapHostRef);
        await vmContext.evalClosure(code, evalRefs, VMFunction.registerOptions);

        if (this.singleContext) {
            this.context = evalContext;
            this.registered = true;
        }
    }

    static _sanitizeHostError(err) {
        const name = TypeTester.isObject(err) && Util.nonemptyString(err.name) ? err.name : "Error",
            msg = typeof err?.message === "string" ? err.message : String(err);

        const clean = new VMError(msg);
        clean.name = name;
        clean.stack = Util.empty(msg) ? name : `${name}: ${msg}`;

        return clean;
    }

    static _wrapHostRef(func) {
        return (...args) =>
            Util.maybeAsyncThen(
                () => func(...args),
                undefined,
                err => {
                    throw VMFunction._sanitizeHostError(err);
                }
            );
    }

    static _resolveReference(ref, propertyMap) {
        if (typeof ref === "function") {
            return ref;
        }

        if (typeof ref !== "string" || !ref.startsWith(this.pathPrefix)) {
            throw new VMError("Invalid reference function path", ref);
        }

        const path = ref.slice(this.pathPrefix.length);

        let parent;
        ({ obj: ref, parent } = VMUtil.resolveObject(path, propertyMap));

        if (typeof ref === "undefined") {
            throw new VMError("Couldn't resolve reference function");
        }

        return ref.bind(parent);
    }

    static _takesContextArg(func) {
        return typeof func === "function" && Util.first(FunctionUtil.functionArgumentNames(func)) === "context";
    }

    static _resolveBinds(func, binds, propertyMap) {
        FunctionUtil.requireFunction(func, VMError, "Can't bind unresolved ref function");

        if (!Array.isArray(binds) || Util.empty(binds)) {
            return func;
        }

        const args = binds.map(bind => {
            if (typeof bind !== "string") {
                return bind;
            }

            if (bind.startsWith(this.optionalPathPrefix)) {
                const path = bind.slice(this.optionalPathPrefix.length);

                try {
                    return VMUtil.resolveObject(path, propertyMap).obj;
                } catch {
                    return undefined;
                }
            }

            if (!bind.startsWith(this.pathPrefix)) {
                return bind;
            }

            const path = bind.slice(this.pathPrefix.length);
            return VMUtil.resolveObject(path, propertyMap).obj;
        });

        return FunctionUtil.bindArgs(func, args);
    }

    _getRefFunc(propertyMap) {
        if (this._resolved) {
            return this.ref;
        }

        let func = VMFunction._resolveReference(this.ref, propertyMap);
        func = VMFunction._resolveBinds(func, this.binds, propertyMap);

        return func;
    }

    _takesContext(func) {
        if (typeof this.takesContext !== "undefined") {
            return this.takesContext;
        }

        return VMFunction._takesContextArg(func ?? this.ref);
    }

    _getRegisterCode() {
        if (typeof this._registerCode !== "undefined") {
            return this._registerCode;
        }

        const options = {
            objName: this.parent,
            funcName: this.name,
            type: this.type
        };

        const funcOptions = {
            stringFunc: this._stringFunc,
            func: this._stringFunc ? this.ref : undefined
        };

        const errorOptions = {
            class: this.exits ? this.errorClass : undefined
        };

        this._registerCode = getRegisterCode(options, funcOptions, errorOptions);
        return this._registerCode;
    }

    _getOtherRefs(propertyMap, evalContext) {
        if (!this._stringFunc || this._resolved) {
            return [];
        }

        return this.otherRefs.map(ref => {
            let func = VMFunction._resolveReference(ref.ref, propertyMap);

            if (VMFunction._takesContextArg(func)) {
                func = FunctionUtil.bindArgs(func, evalContext);
            }

            func = VMFunction._resolveBinds(func, ref.binds ?? [], propertyMap);

            return func;
        });
    }
}

export default VMFunction;
