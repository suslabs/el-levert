import { WebSocket } from "ws";

import HTTPWebSocketServer from "../server/HTTPWebSocketServer.js";

import { getLogger } from "../LevertClient.js";

import Util from "../util/Util.js";
import { httpStatusCodes } from "../util/misc/HttpStatusCodes.js";
import HTTPUtil from "../util/vm/HTTPUtil.js";

class GatewayServer extends HTTPWebSocketServer {
    static $name = "gateway";

    static defaultHost = "127.0.0.1";
    static defaultPort = 8081;

    static closeTimeout = 5 * Util.durationMillis.second;

    constructor(host, port, options) {
        super(host, port, options);

        this.sockets = new Set();

        this._handleConnection = this._handleConnection.bind(this);
    }

    onStart() {
        this.websocketServer.on("connection", this._handleConnection);
    }

    onListening() {
        const address = HTTPUtil.formatAdvertisedHost(this.host, this.httpServer.address().port);
        getLogger().info(`WebSocket server listening on ${address}.`);
    }

    onStop() {
        getLogger().info("Stopping WebSocket server...");

        for (const socket of this.sockets) {
            socket.removeAllListeners("close");
            socket.removeAllListeners("error");
            socket.on("error", () => {});

            if (socket.readyState !== WebSocket.CLOSED) {
                const timer = setTimeout(() => socket.terminate(), GatewayServer.closeTimeout);
                timer.unref();

                socket.once("close", () => clearTimeout(timer));
                socket.close();
            }
        }

        this.sockets.clear();
    }

    handleRequest(req, res) {
        HTTPWebSocketServer._writeHTTPRejection(res, httpStatusCodes.UPGRADE_REQUIRED, {
            headers: { Upgrade: "websocket" }
        });
    }

    _handleConnection(socket, req) {
        this.sockets.add(socket);

        this.emit("connection", socket, req);

        socket.on("message", (data, isBinary) => {
            this.emit("message", socket, data, isBinary);
        });

        socket.on("close", (code, reason) => {
            this.sockets.delete(socket);
            this.emit("close", socket, code, reason);
        });

        socket.on("error", err => {
            this.sockets.delete(socket);
            this.emit("error", socket, err);
        });
    }
}

export default GatewayServer;
