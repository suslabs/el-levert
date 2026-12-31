import ivm from "isolated-vm";
const { Isolate } = ivm;

import IsolateInspector from "../inspector/IsolateInspector.js";

import FakeUtil from "../classes/FakeUtil.js";
import FakeTag from "../classes/FakeTag.js";
import FakeMsg from "../classes/FakeMsg.js";
import FakeVM from "../classes/FakeVM.js";
import { FakeHTTP } from "../classes/FakeHTTP.js";

import ContextFunctions from "./ContextFunctions.js";
import EventLoop from "./EventLoop.js";
import VMObjectRegistry from "./VMObjectRegistry.js";

import Functions from "./Functions.js";
import globalNames from "./globalNames.json" assert { type: "json" };
import funcNames from "./funcNames.json" assert { type: "json" };

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import VMUtil from "../../../util/vm/VMUtil.js";

import VMError from "../../../errors/VMError.js";
import { VMErrors } from "../VMErrors.js";

class EvalContext {
    static filename = "script.js";
    static evaluated = "evaluated script";

    static allowPromiseReturn = true;

    static initFunctions() {
        this.functions = ContextFunctions.fromMaps(Functions, {
            global: globalNames,
            func: funcNames
        });
    }

    constructor(options, inspectorOptions) {
        options = ObjectUtil.guaranteeObject(options);
        this.options = options;

        inspectorOptions = ObjectUtil.guaranteeObject(inspectorOptions);
        this.inspectorOptions = inspectorOptions;

        this.memLimit = Util.normalizeLimit(options.memLimit);
        this.timeLimit = Util.normalizeLimit(options.timeLimit);

        this.logContent = options.logContent ?? true;

        this.children = new Set();

        const parent = options.parent;

        if (parent != null) {
            this.parent = parent;
            this.depth = parent.depth + 1;
            parent.children.add(this);
        } else {
            this.depth = 0;
        }

        this.vmObjects = new VMObjectRegistry();

        this.enableInspector = inspectorOptions.enable ?? false;
        this.inspectorSession = inspectorOptions.inspectorSession ?? null;

        this._aborter = new AbortController();
        this.abortSignal = this._aborter.signal;

        this._disposed = false;
        this._aborted = false;

        this.cancelSignal = options.signal ?? null;
        this._onCancel = null;

        this._attachCancel();
    }

    get aborted() {
        return this._aborted;
    }

    get disposed() {
        return this._disposed;
    }

    get rootContext() {
        let curr = this;

        while (typeof curr.parent !== "undefined") {
            curr = curr.parent;
        }

        return curr;
    }

    get scriptName() {
        return this.enableInspector ? `file:///${EvalContext.filename}` : `(<${EvalContext.evaluated}>)`;
    }

    get timeElapsed() {
        this._checkIsolate();
        return Number(this.isolate.wallTime / 1_000_000n);
    }

    get timeRemaining() {
        this._checkIsolate();
        return this.timeLimit > 0 ? Util.clamp(this.timeLimit - this.timeElapsed, 0) : NaN;
    }

    async getIsolate(values) {
        this.abortSignal.throwIfAborted();
        values = ObjectUtil.guaranteeObject(values);

        if (typeof this.isolate === "undefined") {
            this._setupInspector();
            await this._setupIsolate(values);
        }

        return this.isolate;
    }

    async compileScript(code) {
        this._checkIsolate();
        this.abortSignal.throwIfAborted();

        this._disposeScript();
        this.vmObjects.delete("code", false);

        const script = await this._compileScript(code, true);
        await this.vmObjects.set("code", code);

        return script;
    }

    async runScript(code) {
        this._checkIsolate();
        const compileNow = Util.nonemptyString(code);

        let script = null;

        if (compileNow) {
            try {
                script = await this._compileScript(code, false);
            } catch (err) {
                return [undefined, err];
            }
        } else if (typeof this._script === "undefined") {
            throw new VMError("Can't run, no script was compiled");
        } else {
            script = this._script;
        }

        const config = {
            timeout: this.timeLimit !== -1 ? this.timeLimit : undefined,
            promise: EvalContext.allowPromiseReturn,
            copy: true
        };

        try {
            if (compileNow) {
                await this.vmObjects.set("code", code);
            }

            await this.inspector.waitForConnection(this.abortSignal);

            return await script
                .run(this.context, config)
                .then(out => [out, null])
                .catch(err => {
                    if (!this.enableInspector && !VMErrors.customNames.has(err.name)) {
                        VMUtil.rewriteIVMStackTrace(err);
                    }

                    return [undefined, err];
                });
        } finally {
            if (compileNow && script !== null) {
                try {
                    script.release();
                } catch {}

                if (!this._disposed) {
                    this.vmObjects.delete("code", false);
                }
            }
        }
    }

    abort(reason) {
        if (this._disposed || this._aborted) {
            return;
        }

        this._aborted = true;
        this._detachCancel();
        this._aborter.abort(reason);

        for (const child of this.children) {
            child.abort(reason);
        }

        this._disposeEventLoop(false);

        // Dispose any inspector channel (even if never connected) before disposing the isolate to avoid a native isolated-vm abort.
        this.inspector?.dispose();
        this._disposeIsolate();
    }

    throwIfAborted() {
        if (this._aborted) {
            this.abortSignal.throwIfAborted();
        }
    }

    dispose() {
        if (this._disposed) {
            return;
        }

        this._disposed = true;
        this._detachCancel();
        this._aborter.abort();

        if (typeof this.parent === "undefined") {
            FakeHTTP.resetContext(this);
        }

        this._disposeChildren();
        this._disposeInspector();
        this._disposeEventLoop();
        this.vmObjects.dispose();
        this._disposeScript();
        this._disposeContext();
        this._disposeIsolate();
        this._removeFromParent();
    }

    _checkIsolate() {
        if (typeof this.isolate === "undefined") {
            throw new VMError("Isolate not initialized");
        }
    }

    _setupInspector() {
        this.inspector = new IsolateInspector(this.enableInspector, this.inspectorOptions);
    }

    async _setInfo() {
        await this.vmObjects.set("util", Object, [FakeUtil.getInfo()]);
    }

    async _setMsg(msg, replyMsg = null) {
        if (msg != null) {
            await this.vmObjects.set("msg", FakeMsg, [msg, false, replyMsg], "fixedMsg");
        }
    }

    async _setTag(tag, args) {
        if (tag != null) {
            await this.vmObjects.set("tag", FakeTag, [tag, args], "fixedTag");
        }
    }

    async _setVM() {
        await this.vmObjects.set("vm", FakeVM, [], "vmProps");
    }

    _setPropertyMap() {
        const propertyMap = new Map();

        if (typeof this.vmObjects.msg !== "undefined") {
            propertyMap.set("msg", this.vmObjects.msg);
        }

        this._propertyMap = propertyMap;
    }

    _setRequestIdentity(tag) {
        const sub = this.options.requestUserId ?? this.parent?.requestIdentity.sub;

        const hasTag = tag != null,
            identity = { source: hasTag ? "tag" : "eval" };

        if (Util.nonemptyString(sub)) {
            identity.sub = sub;

            if (hasTag) {
                identity.tag = tag.name;
                identity.tagOwner = tag.owner;
            }
        }

        this.requestIdentity = identity;
    }

    async _setupContext(values) {
        const { msg, tag, args, replyMsg } = values;

        this._setRequestIdentity(tag);

        const context = await this.isolate.createContext({
            inspector: this.enableInspector
        });

        this.context = context;

        await this.vmObjects.create(context);
        this.eventLoop = new EventLoop(this);
        this.eventLoop.setup();

        await this._setInfo();
        await this._setMsg(msg, replyMsg);
        await this._setTag(tag, args);
        await this._setVM();

        this._setPropertyMap();
        await EvalContext.functions.register(this, this._propertyMap);
    }

    async _setupIsolate(values) {
        const config = {
            memoryLimit: this.memLimit !== -1 ? this.memLimit : undefined,
            inspector: this.enableInspector
        };

        this.isolate = new Isolate(config);

        await this._setupContext(values);
        this.abortSignal.throwIfAborted();
        this.inspector.create(this.isolate);
    }

    async _compileScript(code, setScript) {
        code = this.inspector.getDebuggerCode(code);

        let script;

        try {
            script = await this.isolate.compileScript(code, {
                filename: this.scriptName
            });
        } catch (err) {
            if (!this.enableInspector) {
                VMUtil.rewriteIVMStackTrace(err);
            }

            throw err;
        }

        if (setScript) {
            this._script = script;
        }

        return script;
    }

    _attachCancel() {
        if (this.cancelSignal === null) {
            return;
        }

        if (this.cancelSignal.aborted) {
            this.abort(this.cancelSignal.reason);
            return;
        }

        this._onCancel = () => this.abort(this.cancelSignal.reason);
        this.cancelSignal.addEventListener("abort", this._onCancel, { once: true });
    }

    _detachCancel() {
        if (this._onCancel === null) {
            return;
        }

        this.cancelSignal.removeEventListener("abort", this._onCancel);
        this._onCancel = null;
    }

    _disposeChildren() {
        while (!Util.empty(this.children)) {
            const child = this.children.values().next().value;
            child.dispose();
        }
    }

    _disposeInspector() {
        this.inspector?.dispose();
        delete this.inspector;
    }

    _disposeEventLoop(clearGuest = true) {
        this.eventLoop?.dispose(clearGuest);
        delete this.eventLoop;
    }

    _disposeScript() {
        this._script?.release();
        delete this._script;
    }

    _disposeContext() {
        this.context?.release();
        delete this.context;

        delete this._propertyMap;
    }

    _disposeIsolate() {
        if (!this.isolate?.isDisposed) {
            this.isolate?.dispose();
        }

        delete this.isolate;
    }

    _removeFromParent() {
        this.parent?.children.delete(this);
        delete this.parent;
    }
}

export default EvalContext;
