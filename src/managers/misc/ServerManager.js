import net from "node:net";

import Manager from "../Manager.js";
import Server from "../../server/Server.js";

import { getConfig } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import RateLimiter from "../../util/misc/RateLimiter.js";

import ManagerError from "../../errors/ManagerError.js";

class ServerManager extends Manager {
    static $name = "serverManager";
    static loadPriority = 0;

    static ipv4MappedPrefix = "::ffff:";

    static normalizePeerIP(addr) {
        if (!Util.nonemptyString(addr)) {
            return "unknown";
        }

        const lower = addr.toLowerCase();

        if (lower.startsWith(ServerManager.ipv4MappedPrefix)) {
            const tail = lower.slice(ServerManager.ipv4MappedPrefix.length);

            if (net.isIPv4(tail)) {
                return tail;
            }
        }

        return lower;
    }

    constructor(enabled = true, options) {
        super(enabled, options);

        this.limit = this.options.limit ?? getConfig().apiRateLimit;
        this.window = this.options.window ?? getConfig().apiRateLimitWindow;

        this.servers = new Map();
    }

    load() {
        this.rateLimiter = new RateLimiter(this.limit, this.window, { sweepInterval: this.window });
    }

    unload() {
        this.destroyAll();
        this.rateLimiter.destroy();
    }

    create(serverClass, args = [], options) {
        if (!TypeTester.isClass(serverClass)) {
            throw new ManagerError("Invalid server class");
        } else if (!Array.isArray(args)) {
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
            server.start();
        }

        return server;
    }

    get(target) {
        const name = ObjectUtil.resolveName(target);
        return this.servers.get(name) ?? null;
    }

    start(target) {
        const name = ObjectUtil.resolveName(target),
            server = this.servers.get(name);

        if (typeof server === "undefined") {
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
        const name = ObjectUtil.resolveName(target),
            server = this.servers.get(name);

        if (typeof server === "undefined") {
            return null;
        }

        server.stop();
        this.servers.delete(name);

        if (server.ingress === this) {
            server.ingress = null;
        }

        return server;
    }

    destroyAll() {
        for (const name of this.servers.keys()) {
            this.destroy(name);
        }
    }

    evaluate(req) {
        const ip = ServerManager.normalizePeerIP(req.socket.remoteAddress);

        if (this.rateLimiter.check(ip)) {
            return { allowed: true, retryAfter: 0 };
        }

        const resetMs = this.rateLimiter.getTimeToReset(ip),
            retryAfter = Math.max(1, Math.ceil(resetMs / Util.durationMillis.second));

        return { allowed: false, retryAfter };
    }
}

export default ServerManager;
