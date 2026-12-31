import { URL, URLSearchParams } from "node:url";

import WebSocket from "ws";

import InspectorPacketParser from "./InspectorPacketParser.js";
import InspectorPacketDispatcher from "./InspectorPacketDispatcher.js";

import InspectorModes from "./InspectorModes.js";

import { getConfig, getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import HTTPUtil from "../../../util/vm/HTTPUtil.js";
import { getCloseReason } from "../../../util/misc/WebsocketCloseCodes.js";
import PendingStore from "../../../util/misc/PendingStore.js";

import VMError from "../../../errors/VMError.js";

class InspectorSession {
    static inspectorUrl = "devtools://devtools/bundled/js_app.html";
    static inspectorCompatUrl = "devtools://devtools/bundled/inspector.html";
    static inspectorOptions = {
        experiments: true,
        v8only: true
    };

    static faviconUrl = "https://nodejs.org/static/images/favicons/favicon.ico";

    static ticketStates = Object.freeze({
        pending: "pending",
        open: "open",
        consumed: "consumed",
        revoked: "revoked"
    });

    constructor(server, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.server = server;

        this.uuid = options.uuid ?? "";
        this.mode = options.mode ?? "";
        this.userId = options.userId ?? null;

        this.title = options.title ?? `${getConfig().botName}[${process.pid}]`;
        this.description = options.description ?? "node.js instance";
        this.url = options.url ?? "file://";

        this.logPackets = options.logPackets ?? false;
        this.actionTimeout = Util.normalizeLimit(options.actionTimeout);

        this._inspectorContexts = [];

        this._inspectorSocket = null;
        this._actionTimeoutId = null;

        this._ticketState = this.mode === InspectorModes.user ? InspectorSession.ticketStates.pending : null;
        this._ticketTimeout = null;
        this._ticketExpiresAt = null;
        this._ticketTimer = null;

        this._attached = false;
        this._attachError = null;
        this._attachPromise = null;
        this._resolveAttach = null;
        this._rejectAttach = null;

        this._packetState = new PendingStore();

        this.sendReply = this.sendReply.bind(this);
    }

    get inspectorConnected() {
        return this._getContext()?.inspector.connected ?? false;
    }

    get wsPath() {
        return `/${this.uuid}`;
    }

    get listPath() {
        return this.mode === InspectorModes.user ? `/${this.uuid}/json/list` : "/json/list";
    }

    get versionPath() {
        return this.mode === InspectorModes.user ? `/${this.uuid}/json/version` : "/json/version";
    }

    getAttachInfo(host) {
        const websocketUrl = this._getWebSocketUrl(host),
            listUrl = this._getHttpUrl(host, this.listPath);

        const launchConfig = {
            type: "node",
            request: "attach",
            name: "Attach to User Inspector",
            websocketAddress: websocketUrl,
            skipFiles: ["<node_internals>/**"]
        };

        const info = {
            connectTimeout: this._ticketTimeout,
            listUrl,
            launchConfig,
            uuid: this.uuid,
            websocketUrl
        };

        if (this.mode !== InspectorModes.user) {
            info.devtoolsUrl = this._getDevtoolsUrl(host, true);
        }

        return info;
    }

    getTargetInfo(host) {
        const info = {
            description: this.description,
            faviconUrl: InspectorSession.faviconUrl,
            id: this.uuid,
            title: this.title,
            type: "node",
            url: this.url,
            webSocketDebuggerUrl: this._getWebSocketUrl(host)
        };

        if (this.mode !== InspectorModes.user) {
            info.devtoolsFrontendUrl = this._getDevtoolsUrl(host);
            info.devtoolsFrontendUrlCompat = this._getDevtoolsUrl(host, true);
        }

        return info;
    }

    getVersionInfo() {
        return {
            Browser: `node.js/${process.version}`,
            "Protocol-Version": "1.1"
        };
    }

    openTicket(timeout) {
        if (this.mode !== InspectorModes.user || this._ticketState !== InspectorSession.ticketStates.pending) {
            return false;
        }

        this._ticketState = InspectorSession.ticketStates.open;
        timeout = Util.normalizeLimit(timeout);

        if (timeout > 0) {
            this._ticketTimeout = timeout;
            this._ticketExpiresAt = Util.createDeadline(timeout);
            this._ticketTimer = setTimeout(() => this._expireTicket(), timeout);
            this._ticketTimer.unref();
        }

        return true;
    }

    isTicketEligible(now = Date.now()) {
        if (this.mode !== InspectorModes.user) {
            return true;
        }

        if (this._ticketState !== InspectorSession.ticketStates.open) {
            return false;
        }

        if (this._ticketExpiresAt !== null && now >= this._ticketExpiresAt) {
            this._expireTicket();
            return false;
        }

        return true;
    }

    consumeTicket(now = Date.now()) {
        if (this.mode !== InspectorModes.user) {
            return true;
        }

        if (!this.isTicketEligible(now)) {
            return false;
        }

        this._ticketState = InspectorSession.ticketStates.consumed;
        return true;
    }

    markDebuggerReady() {
        if (this._attached || this.mode !== InspectorModes.user) {
            return;
        }

        this._attached = true;
        this._clearTicketTimer();
        this._ticketExpiresAt = null;
        this._settleAttach(true);
    }

    revokeTicket(reason) {
        if (this.mode !== InspectorModes.user || this._ticketState === InspectorSession.ticketStates.revoked) {
            return;
        }

        if (this._ticketState !== InspectorSession.ticketStates.consumed) {
            this._ticketState = InspectorSession.ticketStates.revoked;
        }

        this._cancelAttach(reason ?? new VMError("Inspector session was revoked"));
    }

    async waitForAttach(signal = null) {
        signal?.throwIfAborted();

        if (this._attached || this.mode !== InspectorModes.user) {
            return;
        }

        if (this._attachError !== null) {
            throw this._attachError;
        }

        await Util.raceSignal(this._getAttachPromise(), signal);
    }

    sendReply(msg) {
        if (this._inspectorSocket === null || this._inspectorSocket.readyState !== WebSocket.OPEN) {
            return;
        }

        const packet = InspectorPacketParser.parse(msg);

        if (packet === null) {
            this._closeSocket();
            return;
        }

        InspectorPacketDispatcher.dispatchOutgoing(packet, this, this._packetState);

        if (this.logPackets) {
            getLogger().debug(`Sending: ${msg}`);
        }

        this._inspectorSocket.send(msg);
    }

    pushContext(context) {
        const previous = this._getContext();

        this._inspectorContexts.push(context);
        this._syncInspectorContext(previous);
    }

    popContext(context) {
        const idx = this._inspectorContexts.lastIndexOf(context);

        if (idx === -1) {
            return;
        }

        const previous = this._getContext();

        this._inspectorContexts.splice(idx, 1);
        this._syncInspectorContext(previous);
    }

    attachSocket(socket) {
        if (this._inspectorSocket !== null) {
            socket.close();
            return;
        }

        getLogger().debug("Inspector server: Received connection.");
        this._inspectorSocket = socket;

        const context = this._getContext();

        if (context === null) {
            getLogger().info("No script is running. Disconnecting inspector.");
            this._closeSocket();
            return;
        }

        socket.on("error", err => {
            getLogger().error("Inspector websocket closing with error:", err);
            this._onSocketClosed(socket);
        });

        socket.on("close", code => {
            getLogger().debug(`Inspector websocket closed with code: ${code} (${getCloseReason(code)})`);
            this._onSocketClosed(socket);
        });

        socket.on("message", msg => {
            if (this._inspectorSocket !== socket) {
                return;
            }

            msg = msg.toString("utf-8");

            if (this.logPackets) {
                getLogger().debug(`Received: ${msg}`);
            }

            const packet = InspectorPacketParser.parse(msg);

            if (packet === null) {
                socket.close();
                return;
            }

            InspectorPacketDispatcher.dispatchIncoming(packet, this, this._packetState);

            try {
                this._getContext()?.inspector.sendMessage(msg);
            } catch (err) {
                getLogger().error("Error occurred while sending message to inspector:", err);
                socket.close();
            }
        });

        try {
            this._connectInspector(context);
        } catch (err) {
            getLogger().error("Error occurred while connecting inspector:", err);
            this._closeSocket(true);
            this._onSocketClosed(socket);
        }
    }

    startActionTimeout() {
        if (this.mode !== InspectorModes.user || this.actionTimeout === -1) {
            return;
        }

        this.clearActionTimeout();
        this._actionTimeoutId = setTimeout(() => this._onActionTimeout(), this.actionTimeout);
        this._actionTimeoutId.unref();
    }

    resetActionTimeout() {
        if (this._actionTimeoutId === null) {
            return;
        }

        this.startActionTimeout();
    }

    clearActionTimeout() {
        if (this._actionTimeoutId !== null) {
            clearTimeout(this._actionTimeoutId);
            this._actionTimeoutId = null;
        }
    }

    close(reason) {
        this.revokeTicket(reason);
        this._packetState.clear();

        this._disconnectInspector(this._getContext());
        this._closeSocket();
        this._inspectorContexts.length = 0;
    }

    _getAttachPromise() {
        if (this._attachPromise === null) {
            this._attachPromise = new Promise((resolve, reject) => {
                this._resolveAttach = resolve;
                this._rejectAttach = reject;
            });
        }

        return this._attachPromise;
    }

    _settleAttach(ok, err = null) {
        if (ok) {
            this._resolveAttach?.();
        } else {
            this._attachError = err;
            this._rejectAttach?.(err);
        }

        this._attachPromise = null;
        this._resolveAttach = null;
        this._rejectAttach = null;
    }

    _clearTicketTimer() {
        if (this._ticketTimer !== null) {
            clearTimeout(this._ticketTimer);
            this._ticketTimer = null;
        }

        this._ticketTimeout = null;
    }

    _cancelAttach(reason) {
        this._clearTicketTimer();
        this._ticketExpiresAt = null;
        this._packetState.clear();

        if (!this._attached && this._attachError === null) {
            this._settleAttach(false, reason);
        }
    }

    _expireTicket() {
        if (this._attached) {
            return;
        }

        const reason = new VMError("Inspector wasn't connected in time");

        if (this._ticketState === InspectorSession.ticketStates.consumed) {
            this._cancelAttach(reason);
            this._closeSocket();
        } else {
            this.revokeTicket(reason);
        }
    }

    _getContext() {
        return this._inspectorContexts.at(-1) ?? null;
    }

    _getWebSocketUrl(host) {
        return HTTPUtil.joinUrl("ws://", host, this.wsPath);
    }

    _getHttpUrl(host, pathname) {
        return HTTPUtil.joinUrl("http://", host, pathname);
    }

    _getDevtoolsUrl(host, compat = false) {
        const options = {
            ...InspectorSession.inspectorOptions,
            ws: `${host}${this.wsPath}`
        };

        const url = new URL(compat ? InspectorSession.inspectorCompatUrl : InspectorSession.inspectorUrl),
            search = new URLSearchParams(options);

        url.search = search;
        return url.toString();
    }

    _connectInspector(context) {
        if (this._inspectorSocket === null) {
            return;
        }

        context.inspector.onConnection();
    }

    _disconnectInspector(context) {
        this.clearActionTimeout();
        context?.inspector.onDisconnect();
    }

    _syncInspectorContext(previous) {
        const current = this._getContext();

        if (current === previous) {
            return;
        }

        this._disconnectInspector(previous);

        if (current === null) {
            this._closeSocket();
            this.server?.onSessionEmpty(this);
        } else {
            this._connectInspector(current);
        }
    }

    _closeSocket(terminate = false) {
        if (this._inspectorSocket === null) {
            return;
        }

        const socket = this._inspectorSocket;
        this._inspectorSocket = null;

        if (socket.readyState !== WebSocket.CLOSED) {
            if (terminate) {
                socket.terminate();
            } else {
                socket.close();
            }
        }

        getLogger().debug("Closed inspector socket.");
    }

    _onActionTimeout() {
        this._actionTimeoutId = null;
        getLogger().info(`Inspector session ${this.uuid} timed out waiting for a debugger action.`);
        this._disconnectInspector(this._getContext());
        this._closeSocket(true);
    }

    _onSocketClosed(socket) {
        if (this._inspectorSocket !== socket) {
            return;
        }

        this._inspectorSocket = null;
        this._packetState.clear();
        this._disconnectInspector(this._getContext());

        if (this.mode === InspectorModes.user && !this._attached) {
            this._cancelAttach(new VMError("Inspector disconnected before debugger became ready"));
        }
    }
}

export default InspectorSession;
