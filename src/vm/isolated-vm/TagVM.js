import VM from "../VM.js";

import EvalContext from "./context/EvalContext.js";
import { initFakeAxios, resetFakeAxios } from "./classes/FakeHTTP.js";
import VMRequestAuth from "./VMRequestAuth.js";

import InspectorServer from "./inspector/InspectorServer.js";

import InspectorModes from "./inspector/InspectorModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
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

    static logInspectorPackets = false;

    constructor(enabled, options) {
        super(enabled, options);

        this.memLimit = getConfig().memLimit;
        this.timeLimit = getConfig().timeLimit;

        this.enableInspector = getConfig().vmInspector.enable;
        this.enableUserInspector = this.enableInspector && (getConfig().vmInspector.enableUser ?? false);
        this.inspectorMode = this._getInspectorMode();

        this.vmHttp = getConfig().vmHttp;
        this.signingEnabled = this.options.signingEnabled ?? false;

        this._contextStack = new WeakMap();
    }

    get httpPublicKey() {
        return this._requestAuth?.publicKey ?? null;
    }

    async runScript(code, values, options) {
        values = ObjectUtil.guaranteeObject(values);
        options = ObjectUtil.guaranteeObject(options);

        const parent = options.context ?? null,
            logContent = options.logContent ?? parent?.logContent ?? true;

        parent?.abortSignal.throwIfAborted();

        const signal = AbortContext.getSignal(options.signal);
        signal?.throwIfAborted();

        code = transpileScript(code, options);

        if (logContent) {
            TagVM._logUsage(code);
        }

        const inspectorOptions = this._getInspectorOptions(values, options, parent);

        const commandContext = options.commandContext;

        if (inspectorOptions.enable) {
            commandContext?.disableTimeout();
        }

        const contextOptions = {
            memLimit: this.memLimit,
            timeLimit: this.timeLimit,
            logContent,
            requestUserId: commandContext?.author?.id,
            parent,
            signal
        };

        const context = this._createContext(contextOptions, inspectorOptions);

        Benchmark.startTiming("vm_script");

        const [out, outErr] = await this._executeContext(context, code, values, options);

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
        getLogger().isDebugEnabled() && getLogger().debug(`Running script:${LoggerUtil.formatLog(code)}`);
    }

    static _logFinished(info, aborted = false) {
        if (!info && !getLogger().isDebugEnabled()) {
            Benchmark.stopTiming("vm_script", null);
            return;
        }

        const elapsed = Benchmark.stopTiming("vm_script", false),
            level = info ? "info" : "debug",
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

    _setupRequestAuth() {
        if (!this.enabled || !this.signingEnabled) {
            return;
        }

        const { httpPrivateKey, httpPublicKey } = this.options;
        this._requestAuth = new VMRequestAuth(getConfig().botName, httpPrivateKey, httpPublicKey);
    }

    _setupInspectorServer() {
        if (!this.enabled || !this.enableInspector) {
            return;
        }

        const serverHost = getConfig().serverHost,
            inspectorPort = getConfig().vmInspector.port;

        const options = {
            logPackets: TagVM.logInspectorPackets,
            mode: this.inspectorMode,
            userInspectorActionTimeout: getConfig().vmInspector.userActionTimeout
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

        this._popContext(context, stack);

        if (context === root) {
            this._contextStack.delete(root);
        }

        if (ownedSession !== null) {
            this._inspectorServer.onSessionEmpty(ownedSession);
        }

        context.dispose();
    }

    _getInspectorMode() {
        if (!this.enableInspector) {
            return InspectorModes.off;
        }

        return this.enableUserInspector ? InspectorModes.user : InspectorModes.console;
    }

    _getInspectorOptions(values, options, parent) {
        if (parent?.inspectorSession != null) {
            return parent.inspectorOptions;
        }

        let inspectorSession = null,
            connectTimeout = 0;

        switch (this.inspectorMode) {
            case InspectorModes.console:
                inspectorSession = this._inspectorServer.getConsoleSession();
                connectTimeout = getConfig().vmInspector.connectTimeout;

                break;
            case InspectorModes.user:
                if (options.enableInspector) {
                    inspectorSession = this._createUserInspectorSession(values, options);
                    connectTimeout = getConfig().vmInspector.userConnectTimeout;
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
        const userId =
            options.commandContext?.author?.id ??
            options.commandContext?.msg?.author.id ??
            values.msg?.author.id ??
            null;

        return this._inspectorServer.createUserSession({
            title: options.inspectorTitle,
            url: options.inspectorSourceUrl,
            userId
        });
    }

    async _executeContext(context, code, values, options) {
        const session = context.inspectorSession;

        const ownedSession =
            session?.mode === InspectorModes.user && session !== context.parent?.inspectorSession ? session : null;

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

        if (out.file != null) {
            const { data, name } = out.file,
                { file: _, ...outData } = out;

            return {
                ...outData,
                ...DiscordUtil.getFileAttach(ArrayUtil.toBuffer(data), name)
            };
        }

        return out;
    }

    _handleScriptError(err, logContent) {
        switch (err.name) {
            case "VMError":
                if (logContent) {
                    getLogger().debug(`IVM error: ${err.message}`);
                }

                throw err;

            case VMErrors.custom[0]:
                return [err.exitData, "exit"];
            case VMErrors.custom[1]:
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
