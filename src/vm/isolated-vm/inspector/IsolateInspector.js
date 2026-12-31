import InspectorModes from "./InspectorModes.js";

import { getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";
import VMUtil from "../../../util/vm/VMUtil.js";

import VMError from "../../../errors/VMError.js";

class IsolateInspector {
    constructor(enabled, options) {
        this.enabled = enabled;

        options = ObjectUtil.guaranteeObject(options);

        this.sendReply = enabled
            ? FunctionUtil.requireFunction(options.sendReply, VMError, "No reply function provided")
            : options.sendReply;

        this.connectTimeout = options.connectTimeout ?? Util.durationMillis.minute;
        this.inspectorSession = options.inspectorSession ?? null;

        this.connected = false;

        this._channel = null;
        this._wrappedReply = this._handleReply.bind(this);
    }

    create(isolate) {
        if (!this.enabled) {
            return;
        }

        if (this._channel !== null) {
            this.dispose();
        }

        getLogger().debug("Creating inspector channel...");

        if (isolate == null) {
            isolate = this.isolate;
        } else {
            this.isolate = isolate;
        }

        const channel = isolate.createInspectorSession();

        channel.onResponse = (_, msg) => this._wrappedReply(msg);
        channel.onNotification = this._wrappedReply;

        this._channel = channel;

        getLogger().debug("Created channel.");
    }

    async waitForConnection(signal = null) {
        if (!this.enabled) {
            return;
        }

        if (this.inspectorSession?.mode === InspectorModes.user) {
            getLogger().info("Waiting for inspector connection...");
            await this.inspectorSession.waitForAttach(signal);
            return;
        }

        if (this.connected) {
            return;
        }

        getLogger().info("Waiting for inspector connection...");

        await Util.waitForCondition(() => this.connected, new VMError("Inspector wasn't connected in time"), {
            timeout: this.connectTimeout,
            signal
        });
    }

    getDebuggerCode(code) {
        if (!this.enabled) {
            return code;
        }

        return VMUtil.addDebuggerStmt(code);
    }

    sendMessage(msg) {
        if (msg instanceof Buffer) {
            msg = msg.toString("utf-8");
        } else if (typeof msg !== "string") {
            throw new VMError("Invalid message provided");
        }

        if (this._channel === null) {
            return;
        }

        this._channel.dispatchProtocolMessage(msg);
    }

    onConnection() {
        if (this.connected) {
            return;
        }

        getLogger().info("Inspector connected.");

        if (this._channel === null) {
            this.create();
        }

        this.connected = true;
    }

    onDisconnect() {
        if (!this.connected) {
            return;
        }

        getLogger().info("Inspector disconnected.");

        this.dispose();
    }

    dispose() {
        this.connected = false;

        if (this._channel === null) {
            return;
        }

        try {
            this._channel.dispose();
        } catch (err) {
            getLogger().error("Error occurred while disposing inspector channel:", err);
        }

        this._channel = null;
    }

    _handleReply(msg) {
        try {
            this.sendReply(msg);
        } catch (err) {
            getLogger().error("Inspector reply error:", err);
            this.dispose();
        }
    }
}

export default IsolateInspector;
