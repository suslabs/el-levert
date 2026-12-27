import { EventEmitter } from "node:events";

import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";

import ClientError from "../errors/ClientError.js";

class Server extends EventEmitter {
    static defaultHost = "127.0.0.1";
    static defaultPort = 0;

    constructor(host, port, options) {
        super();

        if (!Util.nonemptyString(this.name)) {
            throw new ClientError("Server must have a name");
        }

        FunctionUtil.requireFunction(this.start, ClientError, "Child class must have a start function");
        FunctionUtil.requireFunction(this.stop, ClientError, "Child class must have a stop function");

        this.host = host ?? this.constructor.defaultHost;
        this.port = port ?? this.constructor.defaultPort;

        options = ObjectUtil.guaranteeObject(options);
        this.options = options;

        this.ingress = options.ingress ?? null;
        this._running = false;

        this._onServerError = this._onServerError.bind(this);

        FunctionUtil.wrapMethods(this, ["start", "stop"]);
    }

    get name() {
        return ObjectUtil.resolveName(this.constructor, true);
    }

    get running() {
        return this._running;
    }

    _start() {
        if (this._running) {
            return;
        }

        this._running = true;

        try {
            return this._childStart();
        } catch (err) {
            this._running = false;
            throw err;
        }
    }

    _stop() {
        if (!this._running) {
            return;
        }

        const result = this._childStop();
        this._running = false;

        return result;
    }

    _checkIngress(req) {
        if (this.ingress === null) {
            return null;
        }

        const admission = this.ingress.evaluate(req);
        return admission.allowed ? null : admission.retryAfter;
    }

    _onServerError(err) {
        this.emit("server_error", err);
    }
}

export default Server;
