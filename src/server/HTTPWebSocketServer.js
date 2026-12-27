import http from "node:http";

import { WebSocketServer } from "ws";

import Server from "./Server.js";

import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";
import { getHttpStatusText, httpStatusCodes } from "../util/misc/HttpStatusCodes.js";

import ClientError from "../errors/ClientError.js";

class HTTPWebSocketServer extends Server {
    static rejectCloseTimeout = 5 * Util.durationMillis.second;

    constructor(host, port, options) {
        super(host, port, options);

        FunctionUtil.requireFunction(this.handleRequest, ClientError, "Child class must have a handleRequest function");

        this.httpServer = null;
        this.websocketServer = null;

        this._httpSockets = new Set();

        this._onHTTPConnection = this._onHTTPConnection.bind(this);

        FunctionUtil.wrapMethods(this, ["handleRequest", "handleUpgrade"]);
    }

    start() {
        this.httpServer = http.createServer(this.handleRequest);
        this.websocketServer = new WebSocketServer({
            noServer: true
        });

        this.httpServer.on("connection", this._onHTTPConnection);
        this.httpServer.on("upgrade", this.handleUpgrade);
        this.httpServer.on("error", this._onServerError);
        this.websocketServer.on("error", this._onServerError);

        try {
            FunctionUtil.apply(this.onStart, this);
            this.httpServer.once("listening", () => FunctionUtil.apply(this.onListening, this));
            this.httpServer.listen(this.port, this.host);
        } catch (err) {
            this._cleanupServers();
            throw err;
        }
    }

    stop() {
        FunctionUtil.apply(this.onStop, this);
        this._cleanupServers();
    }

    handleUpgrade(req, socket, head) {
        this.upgrade(req, socket, head, ws => {
            this.websocketServer.emit("connection", ws, req);
        });
    }

    upgrade(req, socket, head, cb) {
        this.websocketServer.handleUpgrade(req, socket, head, ws => {
            this._httpSockets.delete(socket);
            cb(ws);
        });
    }

    static _buildRejection(status, options) {
        options = ObjectUtil.guaranteeObject(options);

        const body = options.body ?? `${status} ${getHttpStatusText(status)}`;

        const headers = {
            "Content-Type": "text/plain",
            ...options.headers
        };

        if (options.retryAfter != null) {
            headers["Retry-After"] = String(options.retryAfter);
        }

        if (options.close) {
            headers.Connection = "close";
        }

        return { body, headers };
    }

    static _writeHTTPRejection(res, status, options) {
        const { body, headers } = HTTPWebSocketServer._buildRejection(status, options);

        res.writeHead(status, headers);
        res.end(body);
    }

    static _writeUpgradeRejection(socket, status, options) {
        if (socket.destroyed) {
            return;
        }

        const { body, headers } = HTTPWebSocketServer._buildRejection(status, options);

        headers["Content-Length"] = Util.getByteLength(body);
        headers.Connection = "close";

        const headerLines = Object.entries(headers)
            .map(([key, value]) => `${key}: ${value}`)
            .join("\r\n");

        const payload = `HTTP/1.1 ${status} ${getHttpStatusText(status)}\r\n${headerLines}\r\n\r\n${body}`;

        if (!socket.writable) {
            socket.destroy();
            return;
        }

        const timer = setTimeout(() => socket.destroy(), HTTPWebSocketServer.rejectCloseTimeout);
        timer.unref();

        socket.once("close", () => clearTimeout(timer));
        socket.once("error", () => socket.destroy());
        socket.end(payload);
    }

    _cleanupServers() {
        this.websocketServer?.close();

        if (this.httpServer?.listening) {
            this.httpServer.close();
        }

        for (const socket of this._httpSockets) {
            socket.destroy();
        }

        this._httpSockets.clear();

        this.websocketServer = null;
        this.httpServer = null;
    }

    _handleRequest(req, res) {
        const retryAfter = this._checkIngress(req);

        if (retryAfter !== null) {
            HTTPWebSocketServer._writeHTTPRejection(res, httpStatusCodes.TOO_MANY_REQUESTS, {
                retryAfter,
                close: true
            });

            return;
        }

        return this._childHandleRequest(req, res);
    }

    _handleUpgrade(req, socket, head) {
        const retryAfter = this._checkIngress(req);

        if (retryAfter !== null) {
            HTTPWebSocketServer._writeUpgradeRejection(socket, httpStatusCodes.TOO_MANY_REQUESTS, {
                retryAfter
            });

            return;
        }

        return this._childHandleUpgrade(req, socket, head);
    }

    _onHTTPConnection(socket) {
        this._httpSockets.add(socket);
        socket.once("close", () => this._httpSockets.delete(socket));
    }
}

export default HTTPWebSocketServer;
