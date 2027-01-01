import VM from "../VM.js";

import EvalContext from "./context/EvalContext.js";
import { initFakeAxios, resetFakeAxios } from "./classes/FakeHTTP.js";
import VMRequestAuth from "./VMRequestAuth.js";
import InspectorServer from "./inspector/InspectorServer.js";

import InspectorModes from "./inspector/InspectorModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";
import AbortContext from "../../util/misc/AbortContext.js";
import VMUtil from "../../util/vm/VMUtil.js";
import { transpileScript } from "../../util/vm/transpileScript.js";

import VMError from "../../errors/VMError.js";
import { VMErrors, vmErrorMessages } from "./VMErrors.js";

class TagVM extends VM {
    static $name = "tagVM";
    static VMname = "isolated-vm";

    static loadPriority = 1;
    static maxContextDepth = 5;

    static logInspectorPackets = false;

    constructor(enabled, options) {
        super(enabled, options);

        const config = getConfig(),
            vm = config.vm,
            features = config.features;

        this.memLimit = vm.memLimit;
        this.timeLimit = vm.timeLimit;

        this.enableInspector = features.vmInspector;
        this.enableUserInspector = this.enableInspector && (features.userVmInspector ?? false);
        this.inspectorMode = this._getInspectorMode();

        this.vmHttp = vm.http;
        this.signingEnabled = this.options.signingEnabled ?? false;

        this._contextStack = new Map();
        this._activeContexts = new Set();
    }

    get httpPublicKey() {
        return this._requestAuth?.publicKey ?? null;
    }

    async runScript(code, values, options) {
        values = ObjectUtil.guaranteeObject(values);
        options = ObjectUtil.guaranteeObject(options);

        const parent = options.context ?? null;
        const logContent = options.logContent ?? parent?.logContent ?? true;

        parent?.abortSignal.throwIfAborted();

        if (parent !== null && parent.depth + 1 > TagVM.maxContextDepth) {
            throw new VMError("Maximum nested tag execution depth exceeded");
        }

        const timeLimit = this._resolveTimeLimit(parent);

        const signal = AbortContext.getSignal(options.signal);
        signal?.throwIfAborted();

        code = transpileScript(code, options);

        if (logContent) {
            TagVM._logUsage(code);
        }

        const commandContext = options.commandContext;

        let inspectorOptions, context, ownedSession;

        try {
            inspectorOptions = this._getInspectorOptions(values, parent, options);

            const session = inspectorOptions.inspectorSession;
            ownedSession =
                session?.mode === InspectorModes.user && session !== parent?.inspectorSession ? session : null;

            if (inspectorOptions.enable) {
                commandContext?.disableTimeout();
            }

            const contextOptions = {
                memLimit: this.memLimit,
                timeLimit,
                logContent,
                requestUserId: commandContext?.author?.id,
                parent,
                signal
            };

            context = this._createContext(contextOptions, inspectorOptions);
        } catch (err) {
            if (ownedSession != null && typeof this._inspectorServer !== "undefined") {
                this._inspectorServer.onSessionEmpty(ownedSession);
            }

            throw err;
        }

        Benchmark.startTiming("vm_script");

        const [out, outErr] = await this._executeContext(context, code, values, options, ownedSession);

        TagVM._logFinished(inspectorOptions.enable, context.aborted);
        context.throwIfAborted();

        const [data, dataType] = outErr ? this._handleScriptError(outErr, logContent) : this._handleScriptOutput(out);

        if (logContent) {
            TagVM._logOutput(data, dataType);
        }

        return data;
    }

    load() {
        this._setupRequestAuth();
        initFakeAxios(this.vmHttp, this._requestAuth);

        EvalContext.initFunctions();
        this._setupInspectorServer();
    }

    unload() {
        const unloadError = new VMError("VM is unloading");

        for (const context of [...this._activeContexts]) {
            context.abort(unloadError);
            this._disposeContext(context, null);
        }

        resetFakeAxios();
        delete this._requestAuth;

        if (typeof this._inspectorServer !== "undefined") {
            getClient().serverManager.destroy(this._inspectorServer);
            delete this._inspectorServer;
        }
    }

    getDisabledMessage() {
        return "Eval is disabled";
    }

    static _logUsage(code) {
        if (getLogger().isDebugEnabled()) {
            getLogger().debug(`Running script:${LoggerUtil.formatLog(code)}`);
        }
    }

    static _logFinished(info, aborted = false) {
        if (!info && !getLogger().isDebugEnabled()) {
            Benchmark.stopTiming("vm_script", null);
            return;
        }

        const elapsed = Benchmark.stopTiming("vm_script", false);

        const level = info ? "info" : "debug",
            status = aborted ? "was aborted after" : "took";

        getLogger().log(level, `Script execution ${status} ${Util.formatNumber(elapsed)} ms.`);
    }

    static _logOutput(out, dataType) {
        if (getLogger().isDebugEnabled()) {
            const desc = dataType === "script" ? "output" : "data",
                log = dataType === "reply" ? DiscordUtil.formatMessageLog(out) : LoggerUtil.formatLog(out);

            getLogger().debug(`Returning ${dataType} ${desc}:${log}`);
        }
    }

    _resolveTimeLimit(parent) {
        if (parent === null || parent.timeLimit === -1) {
            return this.timeLimit;
        }

        const remaining = parent.timeRemaining;

        if (Number.isFinite(remaining) && remaining <= 0) {
            throw new VMError(VMErrors.timeout.out);
        }

        return remaining;
    }

    _setupRequestAuth() {
        if (!this.signingEnabled) {
            return;
        }

        const { httpPrivateKey, httpPublicKey } = this.options;
        this._requestAuth = new VMRequestAuth(getConfig().botName, httpPrivateKey, httpPublicKey);
    }

    _setupInspectorServer() {
        if (!this.enableInspector) {
            return;
        }

        const serverHost = getConfig().server.host,
            inspectorPort = getConfig().vm.inspector.port;

        const options = {
            logPackets: TagVM.logInspectorPackets,
            mode: this.inspectorMode,
            userInspectorActionTimeout: getConfig().vm.inspector.userActionTimeout
        };

        this._inspectorServer = getClient().serverManager.create(
            InspectorServer,
            [serverHost, inspectorPort, options],
            { start: true }
        );
    }

    _createContext(options, inspectorOptions) {
        const context = new EvalContext(options, inspectorOptions);

        if (typeof context.parent === "undefined") {
            this._contextStack.set(context, []);
            this._activeContexts.add(context);
        }

        return context;
    }

    _pushContext(context) {
        this._contextStack.get(context.rootContext).push(context);
        context.inspectorSession?.pushContext(context);
    }

    _popContext(context, stack) {
        for (const child of context.children) {
            this._popContext(child, stack);
        }

        const idx = stack.lastIndexOf(context);

        if (idx === -1) {
            return false;
        }

        stack.splice(idx, 1);
        context.inspectorSession?.popContext(context);

        return true;
    }

    _disposeContext(context, ownedSession) {
        if (context.disposed) {
            return;
        }

        const root = context.rootContext,
            stack = this._contextStack.get(root);

        try {
            if (typeof stack !== "undefined") {
                this._popContext(context, stack);
            }

            if (context === root) {
                this._contextStack.delete(root);
                this._activeContexts.delete(root);
            }

            if (ownedSession !== null && typeof this._inspectorServer !== "undefined") {
                this._inspectorServer.onSessionEmpty(ownedSession);
            }
        } finally {
            context.dispose();
        }
    }

    _getInspectorMode() {
        if (!this.enableInspector) {
            return InspectorModes.off;
        }

        return this.enableUserInspector ? InspectorModes.user : InspectorModes.console;
    }

    _getInspectorOptions(values, parent, options) {
        if (parent?.inspectorSession != null) {
            return parent.inspectorOptions;
        }

        let inspectorSession = null,
            connectTimeout = 0;

        switch (this.inspectorMode) {
            case InspectorModes.console:
                inspectorSession = this._inspectorServer.getConsoleSession();
                connectTimeout = getConfig().vm.inspector.connectTimeout;

                break;
            case InspectorModes.user:
                if (options.enableInspector) {
                    inspectorSession = this._createUserInspectorSession(values, options);
                    connectTimeout = getConfig().vm.inspector.userConnectTimeout;
                }

                break;
        }

        return {
            connectTimeout,
            enable: inspectorSession !== null,
            inspectorSession,
            sendReply: inspectorSession?.sendReply
        };
    }

    _createUserInspectorSession(values, options) {
        const userId = options.commandContext?.author?.id ?? values.msg?.author.id ?? null;

        return this._inspectorServer.createUserSession({
            title: options.inspectorTitle,
            url: options.inspectorSourceUrl,
            userId
        });
    }

    async _executeContext(context, code, values, options, ownedSession) {
        const onAbort = ownedSession === null ? null : () => ownedSession.close(context.abortSignal.reason);

        if (onAbort !== null) {
            context.abortSignal.addEventListener("abort", onAbort, { once: true });
        }

        try {
            await context.getIsolate(values);
            await context.compileScript(code);
            context.abortSignal.throwIfAborted();

            this._pushContext(context);

            if (ownedSession !== null) {
                ownedSession.openTicket(context.inspectorOptions.connectTimeout);

                const onInspectorReady = options.onInspectorReady;

                if (typeof onInspectorReady === "function") {
                    const attachInfo = this._inspectorServer.getSessionInfo(ownedSession);
                    await onInspectorReady(attachInfo);
                    context.abortSignal.throwIfAborted();
                }
            }

            return await context.runScript();
        } catch (err) {
            return [undefined, err];
        } finally {
            if (onAbort !== null) {
                context.abortSignal.removeEventListener("abort", onAbort);
            }

            this._disposeContext(context, ownedSession);
        }
    }

    _handleScriptOutput(out) {
        return [VMUtil.formatOutput(out), "script"];
    }

    _processReply(msg) {
        const out = JSON.parse(msg);

        if (out.file == null) {
            return out;
        }

        const { data, name } = out.file;
        delete out.file;

        return Object.assign(out, DiscordUtil.getFileAttach(data, name));
    }

    _handleScriptError(err, logContent) {
        switch (err.name) {
            case "VMError":
                if (logContent) {
                    getLogger().debug(`IVM error: ${err.message}`);
                }

                throw err;

            case VMErrors.custom.exit: {
                const exitData = Util.empty(err.message) ? undefined : JSON.parse(err.message);
                return [exitData, "exit"];
            }
            case VMErrors.custom.reply:
                return [this._processReply(err.message), "reply"];
        }

        const out = vmErrorMessages.get(err.message);

        if (typeof out === "undefined") {
            throw err;
        } else {
            getLogger().debug(`IVM error: ${out}.`);

            const vmErr = new VMError(out);
            VMUtil.rewriteIVMStackTrace(vmErr);

            throw vmErr;
        }
    }
}

export default TagVM;
