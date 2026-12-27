import crypto from "node:crypto";
import { URL } from "node:url";

import InspectorSession from "./InspectorSession.js";
import HTTPWebSocketServer from "../../../server/HTTPWebSocketServer.js";

import InspectorModes from "./InspectorModes.js";

import { getConfig, getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import { httpStatusCodes } from "../../../util/misc/HttpStatusCodes.js";

import VMError from "../../../errors/VMError.js";

class InspectorServer extends HTTPWebSocketServer {
    static $name = "inspector";

    static defaultHost = "127.0.0.1";
    static defaultPort = 8080;

    constructor(host, port, options) {
        options = ObjectUtil.guaranteeObject(options);

        super(host, port, options);

        this.mode = options.mode ?? InspectorModes.console;
        this.logPackets = options.logPackets ?? false;
        this.userInspectorActionTimeout = options.userInspectorActionTimeout ?? 0;

        this._sessionUsers = new Map();
        this._sessions = new Map();
        this._consoleSession = null;
    }

    get inspectorConnected() {
        return this._consoleSession?.inspectorConnected ?? false;
    }

    get inspectorUrl() {
        return this._consoleSession?.getAttachInfo(this._getAdvertisedHost()).devtoolsUrl ?? "";
    }

    onStart() {
        getLogger().info("Setting up inspector server...");

        if (this.mode === InspectorModes.console) {
            this._consoleSession = this._createSession({
                mode: InspectorModes.console
            });

            getLogger().info(`## Inspector:\n${this.inspectorUrl}`);
        }

        this.websocketServer.on("connection", this._socketListener);
        this.websocketServer.on("close", this._socketClosed);
    }

    onStop() {
        for (const session of this._sessions.values()) {
            session.close();
        }

        this._sessions.clear();
        this._sessionUsers.clear();
        this._consoleSession = null;

        getLogger().info("Closed inspector server.");
    }

    handleRequest(req, res) {
        const url = this._parseReqURL(req);

        if (url === null) {
            HTTPWebSocketServer._writeHTTPRejection(res, httpStatusCodes.BAD_REQUEST);
            return;
        }

        const session = this._getSessionForHTTP(url.pathname);

        if (session === null || !session.isTicketEligible()) {
            HTTPWebSocketServer._writeHTTPRejection(res, httpStatusCodes.NOT_FOUND);
            return;
        }

        const host = this._getAdvertisedHost(),
            versionPath = this._getSessionPath(session, "version"),
            listPath = this._getSessionPath(session, "list");

        switch (url.pathname) {
            case versionPath:
                this._writeJSON(res, httpStatusCodes.OK, session.getVersionInfo());
                break;
            case listPath:
                this._writeJSON(res, httpStatusCodes.OK, [session.getTargetInfo(host)]);
                break;
            default:
                HTTPWebSocketServer._writeHTTPRejection(res, httpStatusCodes.NOT_FOUND);
                break;
        }
    }

    handleUpgrade(req, socket, head) {
        const url = this._parseReqURL(req);

        if (url === null) {
            HTTPWebSocketServer._writeUpgradeRejection(socket, httpStatusCodes.BAD_REQUEST);
            return;
        }

        const session = this._getSessionForWS(url.pathname);

        if (session === null || !session.isTicketEligible()) {
            HTTPWebSocketServer._writeUpgradeRejection(socket, httpStatusCodes.NOT_FOUND);
            return;
        }

        this.upgrade(req, socket, head, ws => {
            if (!session.consumeTicket()) {
                ws.close();
                return;
            }

            this.websocketServer.emit("connection", ws, req, session);
        });
    }

    createUserSession(options) {
        options = ObjectUtil.guaranteeObject(options);

        if (this.mode !== InspectorModes.user) {
            throw new VMError("User inspector isn't enabled.");
        }

        const userId = options.userId ?? null;

        if (!Util.nonemptyString(userId)) {
            throw new VMError("No user inspector id was provided.");
        } else if (this._sessionUsers.has(userId)) {
            throw new VMError("User already has an active inspector session.");
        }

        const botName = getConfig().botName;

        const session = this._createSession({
            actionTimeout: this.userInspectorActionTimeout,
            description: `${botName} inspector session for ${userId}`,
            mode: InspectorModes.user,
            title: options.title ?? `${botName} inspector [${userId}]`,
            url: options.url ?? "file://",
            userId
        });

        this._sessionUsers.set(userId, session.uuid);
        return session;
    }

    getConsoleSession() {
        return this._consoleSession;
    }

    getSessionInfo(session, host = this._getAdvertisedHost()) {
        return session?.getAttachInfo(host) ?? null;
    }

    onSessionEmpty(session) {
        if (session == null) {
            return;
        }

        session.close();

        if (session.mode !== InspectorModes.user) {
            return;
        }

        this._sessions.delete(session.uuid);

        if (this._sessionUsers.get(session.userId) === session.uuid) {
            this._sessionUsers.delete(session.userId);
        }
    }

    static _reqBaseURL = "http://inspector.invalid";
    static _wildcardIPv6Hosts = new Set(["::", "::0", "0:0:0:0:0:0:0:0"]);

    _createSession(options) {
        options = ObjectUtil.guaranteeObject(options);

        const session = new InspectorSession(this, {
            actionTimeout: 0,
            logPackets: this.logPackets,
            uuid: crypto.randomUUID(),
            ...options
        });

        this._sessions.set(session.uuid, session);
        return session;
    }

    _getAdvertisedHost() {
        const port = this.httpServer?.address()?.port ?? this.port;

        let host = this.host;

        if (host === "0.0.0.0") {
            host = "127.0.0.1";
        } else if (InspectorServer._wildcardIPv6Hosts.has(host)) {
            host = "::1";
        }

        if (host.includes(":") && !host.startsWith("[")) {
            host = `[${host}]`;
        }

        return `${host}:${port}`;
    }

    _parseReqURL(req) {
        const rawURL = req.url;

        if (!Util.nonemptyString(rawURL) || !rawURL.startsWith("/") || rawURL.startsWith("//")) {
            return null;
        }

        try {
            const url = new URL(rawURL, InspectorServer._reqBaseURL);
            return url.origin === InspectorServer._reqBaseURL ? url : null;
        } catch {
            return null;
        }
    }

    _getSessionPath(session, type) {
        switch (type) {
            case "list":
                return session?.listPath ?? "";
            case "version":
                return session?.versionPath ?? "";
            default:
                return "";
        }
    }

    _getSessionForHTTP(pathname) {
        if (this.mode === InspectorModes.console) {
            const versionPath = this._getSessionPath(this._consoleSession, "version"),
                listPath = this._getSessionPath(this._consoleSession, "list");

            return pathname === versionPath || pathname === listPath ? this._consoleSession : null;
        }

        const match = pathname.match(/^\/([^/]+)\/json\/(list|version)$/);

        if (!match) {
            return null;
        }

        const [, uuid] = match;
        return this._sessions.get(uuid) ?? null;
    }

    _getSessionForWS(pathname) {
        if (!Util.nonemptyString(pathname)) {
            return null;
        }

        const match = pathname.match(/^\/([^/]+)$/);

        if (!match) {
            return null;
        }

        const [, uuid] = match;
        return this._sessions.get(uuid) ?? null;
    }

    _writeJSON(res, statusCode, data) {
        res.writeHead(statusCode, {
            "Cache-Control": "no-store",
            "Content-Type": "application/json"
        });

        res.end(JSON.stringify(data));
    }

    _socketListener = (socket, _req, session) => {
        session.attachSocket(socket);
    };

    _socketClosed = () => {
        getLogger().debug("Inspector websocket server closed.");
    };
}

export default InspectorServer;
