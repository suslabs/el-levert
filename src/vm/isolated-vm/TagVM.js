import VM from "../VM.js";

import EvalContext from "./context/EvalContext.js";
import { initFakeAxios, resetFakeAxios } from "./classes/FakeHTTP.js";

import InspectorServer from "./inspector/InspectorServer.js";
import InspectorModes from "./inspector/InspectorModes.js";

import { getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";

import LoggerUtil from "../../util/LoggerUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";

import VMUtil from "../../util/vm/VMUtil.js";
import { transpileScript } from "../../util/vm/transpileScript.js";

import VMError from "../../errors/VMError.js";
import { VMErrors, vmErrorMessages } from "./VMErrors.js";

class TagVM extends VM {
    static $name = "tagVM";
    static VMname = "isolated-vm";

    static loadPriority = 1;

    static logInspectorPackets = false;

    constructor(enabled) {
        super(enabled);

        this.memLimit = getConfig().memLimit;
        this.timeLimit = getConfig().timeLimit;

        this.enableInspector = getConfig().vmInspector.enable;
        this.enableUserInspector = this.enableInspector && (getConfig().vmInspector.enableUser ?? false);
        this.inspectorMode = this._getInspectorMode();

        this.vmHttp = getConfig().vmHttp;
    }

    async runScript(code, values, options) {
        values = ObjectUtil.guaranteeObject(values);
        options = ObjectUtil.guaranteeObject(options);

        const parentContext = options.parentContext ?? null,
            logContent = options.logContent ?? parentContext?.logContent ?? true;

        code = transpileScript(code, options);

        if (logContent) {
            TagVM._logUsage(code);
        }

        const inspectorInfo = this._getInspectorInfo(values, options, parentContext);

        if (inspectorInfo.enable) {
            options.commandContext?.disableTimeout();
        }

        if (
            inspectorInfo.mode === InspectorModes.console &&
            this._inspectorServer?.inspectorConnected &&
            parentContext === null
        ) {
            getLogger().info("Can't run script: inspector is already connected.");
            throw new VMError("Inspector is already connected.");
        }

        Benchmark.startTiming("vm_script");

        let out,
            outErr = null;

        let context = null,
            pushed = false;

        try {
            context = await this._getEvalContext(values, inspectorInfo, parentContext, logContent);

            this._pushContext(context);
            pushed = true;

            if (inspectorInfo.createdSession) {
                await options.onInspectorReady?.(this._inspectorServer.getSessionInfo(inspectorInfo.session));
            }

            [out, outErr] = await context.runScript(code);
        } catch (err) {
            outErr = err;
        } finally {
            if (pushed) {
                this._popContext(context);
            } else if (inspectorInfo.createdSession) {
                this._inspectorServer.onSessionEmpty(inspectorInfo.session);
            }

            context?.dispose();
        }

        TagVM._logFinished(inspectorInfo.enable);

        let dataType;
        [out, dataType] = outErr ? this._handleScriptError(outErr, logContent) : this._handleScriptOutput(out);

        if (logContent) {
            TagVM._logOutput(out, dataType);
        }

        return out;
    }

    load() {
        initFakeAxios(this.vmHttp);

        EvalContext.initFunctions();
        this._setupInspectorServer();
    }

    unload() {
        resetFakeAxios();

        if (typeof this._inspectorServer !== "undefined") {
            this._inspectorServer.close();
            delete this._inspectorServer;
        }
    }

    getDisabledMessage() {
        return "Eval is disabled";
    }

    static _logUsage(code) {
        getLogger().isDebugEnabled() && getLogger().debug(`Running script:${LoggerUtil.formatLog(code)}`);
    }

    static _logFinished(info) {
        if (!info && !getLogger().isDebugEnabled()) {
            Benchmark.stopTiming("vm_script", null);
            return;
        }

        const elapsed = Benchmark.stopTiming("vm_script", false),
            level = info ? "info" : "debug";

        getLogger().log(level, `Script execution took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _logOutput(out, dataType) {
        if (getLogger().isDebugEnabled()) {
            const desc = dataType === "script" ? "output" : "data",
                log = dataType === "reply" ? DiscordUtil.formatMessageLog(out) : LoggerUtil.formatLog(out);

            getLogger().debug(`Returning ${dataType} ${desc}:${log}`);
        }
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

        const server = new InspectorServer(this.enableInspector, serverHost, inspectorPort, options);
        server.setup();

        this._inspectorServer = server;
    }

    async _getEvalContext(values, inspectorInfo, parentContext, logContent) {
        inspectorInfo = ObjectUtil.guaranteeObject(inspectorInfo, {
            connectTimeout: 0,
            enable: false,
            session: null
        });

        const context = new EvalContext(
            {
                memLimit: this.memLimit,
                timeLimit: this.timeLimit,
                parent: parentContext,
                logContent
            },
            {
                connectTimeout: inspectorInfo.connectTimeout,
                enable: inspectorInfo.enable,
                inspectorSession: inspectorInfo.session,
                sendReply: inspectorInfo.session?.sendReply
            }
        );

        await context.getIsolate(values);
        return context;
    }

    _pushContext(context) {
        context.inspectorSession?.pushContext(context);
    }

    _popContext(context) {
        context.inspectorSession?.popContext(context);
    }

    _getInspectorMode() {
        if (!this.enableInspector) {
            return InspectorModes.off;
        }

        return this.enableUserInspector ? InspectorModes.user : InspectorModes.console;
    }

    _getInspectorInfo(values, options, parentContext) {
        values = ObjectUtil.guaranteeObject(values);
        options = ObjectUtil.guaranteeObject(options);

        const parentSession = parentContext?.inspectorSession ?? null;

        if (parentSession !== null) {
            return {
                connectTimeout: parentContext.inspector.connectTimeout,
                createdSession: false,
                enable: true,
                mode: parentSession.mode,
                session: parentSession
            };
        }

        switch (this.inspectorMode) {
            case InspectorModes.console:
                return {
                    connectTimeout: getConfig().vmInspector.connectTimeout,
                    createdSession: false,
                    enable: true,
                    mode: InspectorModes.console,
                    session: this._inspectorServer?.getConsoleSession() ?? null
                };
            case InspectorModes.user:
                if (!options.enableInspector) {
                    break;
                }

                return {
                    connectTimeout: getConfig().vmInspector.userConnectTimeout,
                    createdSession: true,
                    enable: true,
                    mode: InspectorModes.user,
                    session: this._createUserInspectorSession(values, options)
                };
        }

        return {
            connectTimeout: 0,
            createdSession: false,
            enable: false,
            mode: InspectorModes.off,
            session: null
        };
    }

    _createUserInspectorSession(values, options) {
        values = ObjectUtil.guaranteeObject(values);
        options = ObjectUtil.guaranteeObject(options);

        const userId = options.commandContext?.msg.author.id ?? values.msg?.author.id ?? null;

        return this._inspectorServer.createUserSession({
            title: options.inspectorTitle,
            url: options.inspectorSourceUrl,
            userId
        });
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
