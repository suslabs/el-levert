import Manager from "../Manager.js";
import Server from "../../server/Server.js";

import { getConfig } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import RateLimiter from "../../util/misc/RateLimiter.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import ManagerError from "../../errors/ManagerError.js";

class ServerManager extends Manager {
    static $name = "serverManager";
    static loadPriority = 0;

    constructor(enabled = true, options) {
        super(enabled, options);

        this.limit = this.options.limit ?? getConfig().server.rateLimit;
        this.window = this.options.window ?? getConfig().server.rateLimitWindow;

        this.servers = new Map();
        this.rateLimiter = new RateLimiter(this.limit, this.window, {
            sweepInterval: this.window,
            autoStart: false
        });
    }

    load() {
        this.rateLimiter.start();
    }

    unload() {
        try {
            this.destroyAll();
        } finally {
            this.rateLimiter.destroy();
        }
    }

    create(serverClass, args = [], options) {
        if (!TypeTester.isClass(serverClass)) {
            throw new ManagerError("Invalid server class");
        }

        if (!Array.isArray(args)) {
            throw new ManagerError("Invalid server args");
        }

        const server = new serverClass(...args);
        return this.register(server, options);
    }

    register(server, options) {
        if (!(server instanceof Server)) {
            throw new ManagerError("Invalid server instance");
        }

        const name = server.name;

        if (this.servers.has(name)) {
            throw new ManagerError(`Server "${name}" is already registered`, { name });
        }

        server.ingress = this;
        this.servers.set(name, server);

        options = ObjectUtil.guaranteeObject(options);

        if (options.start) {
            try {
                server.start();
            } catch (err) {
                this._detach(name, server);
                throw err;
            }
        }

        return server;
    }

    get(target) {
        const name = ObjectUtil.resolveName(target);
        return this.servers.get(name) ?? null;
    }

    start(target) {
        const server = this.get(target);

        if (server === null) {
            const name = ObjectUtil.resolveName(target);
            throw new ManagerError(`Server "${name}" is not registered`, { name });
        }

        server.start();
        return server;
    }

    stop(target) {
        const server = this.get(target);

        if (server === null) {
            return false;
        }

        server.stop();
        return true;
    }

    destroy(target) {
        const server = this.get(target);

        if (server === null) {
            return null;
        }

        try {
            server.stop();
        } finally {
            this._detach(server.name, server);
        }

        return server;
    }

    destroyAll() {
        const failures = [];

        for (const name of Array.from(this.servers.keys())) {
            try {
                this.destroy(name);
            } catch (err) {
                failures.push(err);
            }
        }

        if (!Util.empty(failures)) {
            throw Util.single(failures) ? Util.first(failures) : new AggregateError(failures, "Server destroy failed");
        }
    }

    evaluate(req) {
        const ip = HTTPUtil.normalizePeerIP(req.socket.remoteAddress);

        if (this.rateLimiter.check(ip)) {
            return { allowed: true, retryAfter: 0 };
        }

        const resetMs = this.rateLimiter.getTimeToReset(ip),
            retryAfter = Math.max(1, Math.ceil(resetMs / Util.durationMillis.second));

        return { allowed: false, retryAfter };
    }

    _detach(name, server) {
        this.servers.delete(name);

        if (server.ingress === this) {
            server.ingress = null;
        }
    }
}

export default ServerManager;
