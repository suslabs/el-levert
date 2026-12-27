import http from "node:http";
import net from "node:net";

import { afterEach, describe, expect, test, vi } from "vitest";
import { WebSocket } from "ws";

import "../../setupGlobals.js";

import Util from "../../src/util/Util.js";
import { httpStatusCodes } from "../../src/util/misc/HttpStatusCodes.js";

import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

function getPort(server) {
    return server.httpServer.address().port;
}

function waitListening(httpServer) {
    if (httpServer.listening) {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        httpServer.once("listening", resolve);
        httpServer.once("error", reject);
    });
}

function rawRequest(port, rawPayload) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(port, "127.0.0.1", () => {
            socket.write(rawPayload);
        });

        let raw = "";
        socket.on("data", chunk => (raw += chunk.toString("utf8")));
        socket.on("end", () => resolve(raw));
        socket.on("close", () => resolve(raw));
        socket.on("error", reject);
    });
}

function httpGet(port, path = "/") {
    return new Promise((resolve, reject) => {
        const req = http.get({ host: "127.0.0.1", port, path, agent: false }, res => {
            let body = "";
            res.on("data", chunk => (body += chunk.toString("utf8")));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });

        req.on("error", reject);
    });
}

let runtime;

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("ServerManager and HTTPWebSocketServer", () => {
    test("validates required name and handlers on Server and HTTPWebSocketServer subclasses", async () => {
        const { default: Server } = await import("../../src/server/Server.js"),
            { default: HTTPWebSocketServer } = await import("../../src/server/HTTPWebSocketServer.js");

        class MissingName extends Server {
            start() {}
            stop() {}
        }

        class MissingStart extends Server {
            static $name = "missingStart";
            stop() {}
        }

        class MissingRequest extends HTTPWebSocketServer {
            static $name = "missingReq";
        }

        expect(() => new MissingName()).toThrow("name");
        expect(() => new MissingStart()).toThrow("start");
        expect(() => new MissingRequest()).toThrow("handleRequest");
    });

    test("normalizes IPv4-mapped IPv6 addresses to canonical IPv4 and manages create/register lifecycle", async () => {
        const { default: ServerManager } = await import("../../src/managers/misc/ServerManager.js"),
            { default: Server } = await import("../../src/server/Server.js"),
            { default: HTTPUtil } = await import("../../src/util/vm/HTTPUtil.js");

        expect(HTTPUtil.normalizePeerIP("127.0.0.1")).toBe("127.0.0.1");
        expect(HTTPUtil.normalizePeerIP("::ffff:127.0.0.1")).toBe("127.0.0.1");
        expect(HTTPUtil.normalizePeerIP("::FFFF:192.0.2.10")).toBe("192.0.2.10");
        expect(HTTPUtil.normalizePeerIP("::1")).toBe("::1");
        expect(HTTPUtil.normalizePeerIP(undefined)).toBe("unknown");

        class FakeServer extends Server {
            static $name = "fake";

            start() {}
            stop() {}
        }

        class ExistingServer extends Server {
            static $name = "existing";

            start() {}
            stop() {}
        }

        class NotAServer {}

        const manager = new ServerManager(true, { limit: 1, window: 5000 });
        manager.load();

        try {
            expect(() => manager.create({})).toThrow("Invalid server class");
            expect(() => manager.create(FakeServer, "bad")).toThrow("Invalid server args");
            expect(() => manager.create(NotAServer)).toThrow("Invalid server instance");
            expect(() => manager.register({})).toThrow("Invalid server instance");

            const server = manager.create(FakeServer, ["127.0.0.1", 0], { start: true });
            expect(server.name).toBe("fake");
            expect(server.ingress).toBe(manager);
            expect(server.running).toBe(true);
            expect(manager.get("fake")).toBe(server);
            expect(() => manager.create(FakeServer, ["127.0.0.1", 0])).toThrow("already registered");

            const existing = new ExistingServer("127.0.0.1", 0);
            expect(manager.register(existing, { start: true })).toBe(existing);
            expect(existing.ingress).toBe(manager);
            expect(existing.running).toBe(true);
            expect(manager.get("existing")).toBe(existing);

            expect(manager.evaluate({ socket: { remoteAddress: "127.0.0.1" } }).allowed).toBe(true);

            const mapped = manager.evaluate({ socket: { remoteAddress: "::ffff:127.0.0.1" } });
            expect(mapped.allowed).toBe(false);
            expect(mapped.retryAfter).toBeGreaterThanOrEqual(1);

            expect(manager.stop("missing")).toBe(false);
            expect(manager.stop(FakeServer)).toBe(true);
            expect(server.running).toBe(false);
            expect(() => manager.start("missing")).toThrow("not registered");

            expect(manager.destroy(server)).toBe(server);
            expect(server.ingress).toBeNull();
            expect(manager.get("fake")).toBeNull();

            class FailingStartServer extends Server {
                static $name = "failingStart";

                start() {
                    throw new Error("boom");
                }

                stop() {}
            }

            const failing = new FailingStartServer("127.0.0.1", 0);
            expect(() => manager.register(failing, { start: true })).toThrow("boom");
            expect(failing.running).toBe(false);
            expect(failing.ingress).toBeNull();
            expect(manager.get("failingStart")).toBeNull();

            manager.unload();
            expect(existing.running).toBe(false);
            expect(existing.ingress).toBeNull();
            expect(manager.get("existing")).toBeNull();
        } finally {
            manager.unload();
        }
    }, 15000);

    test("shares ServerManager across registered servers and returns 426/429 with Retry-After", async () => {
        runtime = await createRuntime({
            loadManagers: true,
            loadVMs: false,
            config: {
                enableWebsocket: true,
                serverHost: "127.0.0.1",
                websocketPort: 0,
                apiRateLimit: 3,
                apiRateLimitWindow: 2 * Util.durationMillis.second
            }
        });

        const { default: HTTPWebSocketServer } = await import("../../src/server/HTTPWebSocketServer.js"),
            { default: GatewayServer } = await import("../../src/gateway/GatewayServer.js");

        class TestHTTPServer extends HTTPWebSocketServer {
            static $name = "secondary";

            handleRequest(req, res) {
                res.writeHead(httpStatusCodes.OK, { "Content-Type": "text/plain" });
                res.end("ok");
            }

            handleUpgrade(req, socket) {
                HTTPWebSocketServer._writeUpgradeRejection(socket, httpStatusCodes.NOT_FOUND);
            }
        }

        const serverManager = runtime.client.serverManager,
            gatewayManager = runtime.client.gatewayManager;

        gatewayManager.active = true;

        const gateway = gatewayManager.gatewayServer,
            secondary = serverManager.create(TestHTTPServer, ["127.0.0.1", 0], { start: true });

        try {
            await Promise.all([waitListening(gateway.httpServer), waitListening(secondary.httpServer)]);

            const gwPort = getPort(gateway),
                secondaryPort = getPort(secondary);

            const upgradeReq = await httpGet(gwPort, "/");
            expect(upgradeReq.status).toBe(426);
            expect(upgradeReq.headers.upgrade).toBe("websocket");

            const ws = new WebSocket(`ws://127.0.0.1:${gwPort}`);
            await new Promise((resolve, reject) => {
                ws.once("open", resolve);
                ws.once("error", reject);
            });
            ws.close();

            const secondaryOk = await httpGet(secondaryPort, "/");
            expect(secondaryOk.status).toBe(200);

            const gwHttp429 = await httpGet(gwPort, "/");
            expect(gwHttp429.status).toBe(429);
            expect(Number(gwHttp429.headers["retry-after"])).toBeGreaterThanOrEqual(1);

            const secondaryHttp429 = await httpGet(secondaryPort, "/");
            expect(secondaryHttp429.status).toBe(429);
            expect(Number(secondaryHttp429.headers["retry-after"])).toBeGreaterThanOrEqual(1);

            const gwUpgrade429 = await rawRequest(
                gwPort,
                "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
            );
            expect(gwUpgrade429).toContain("429 Too Many Requests");
            expect(gwUpgrade429).toMatch(/Retry-After:\s*[1-9]\d*/i);

            const secondaryUpgrade429 = await rawRequest(
                secondaryPort,
                "GET /abc HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
            );
            expect(secondaryUpgrade429).toContain("429 Too Many Requests");
            expect(secondaryUpgrade429).toMatch(/Retry-After:\s*[1-9]\d*/i);

            serverManager.unload();
            expect(gateway.running).toBe(false);
            expect(secondary.running).toBe(false);

            serverManager.load();
            const restarted = serverManager.create(GatewayServer, ["127.0.0.1", 0], { start: true });
            await waitListening(restarted.httpServer);

            const afterReload = await httpGet(getPort(restarted), "/");
            expect(afterReload.status).toBe(426);
        } finally {
            serverManager.destroy("secondary");
            gatewayManager.active = false;
        }
    });

    test("shares one bucket across IPv4 and dual-stack IPv4-mapped peers over real TCP", async () => {
        runtime = await createRuntime({
            loadManagers: false,
            loadVMs: false,
            config: {
                apiRateLimit: 1,
                apiRateLimitWindow: 5000
            }
        });

        const { default: ServerManager } = await import("../../src/managers/misc/ServerManager.js"),
            { default: GatewayServer } = await import("../../src/gateway/GatewayServer.js");

        const manager = new ServerManager(true, { limit: 1, window: 5000 });
        manager.load();

        const gateway = manager.create(GatewayServer, ["::", 0], { start: true });

        try {
            try {
                await waitListening(gateway.httpServer);
            } catch (err) {
                if (err.code === "EAFNOSUPPORT" || err.code === "EADDRNOTAVAIL") {
                    return;
                }

                throw err;
            }

            const port = getPort(gateway);

            expect((await httpGet(port, "/")).status).toBe(426);

            const secondRes = await httpGet(port, "/");
            expect(secondRes.status).toBe(429);
            expect(Number(secondRes.headers["retry-after"])).toBeGreaterThanOrEqual(1);
            expect(manager.rateLimiter.size).toBe(1);
            expect(manager.rateLimiter.getCount("127.0.0.1")).toBe(1);
        } finally {
            manager.unload();
        }
    });

    test("recovers after the rate limit window and supports -1 to disable", async () => {
        runtime = await createRuntime({
            loadManagers: false,
            loadVMs: false,
            config: {
                apiRateLimit: 1,
                apiRateLimitWindow: 200
            }
        });

        const { default: ServerManager } = await import("../../src/managers/misc/ServerManager.js"),
            { default: GatewayServer } = await import("../../src/gateway/GatewayServer.js");

        const manager = new ServerManager(true, { limit: 1, window: 200 });
        manager.load();

        const gateway = manager.create(GatewayServer, ["127.0.0.1", 0], { start: true });

        try {
            await waitListening(gateway.httpServer);
            const port = getPort(gateway);

            expect((await httpGet(port)).status).toBe(426);
            expect((await httpGet(port)).status).toBe(429);

            await new Promise(resolve => setTimeout(resolve, 250));
            expect((await httpGet(port)).status).toBe(426);
        } finally {
            manager.unload();
        }

        const unlimitedManager = new ServerManager(true, { limit: -1, window: 1000 });
        unlimitedManager.load();

        const unlimitedGateway = unlimitedManager.create(GatewayServer, ["127.0.0.1", 0], { start: true });

        try {
            await waitListening(unlimitedGateway.httpServer);
            const port = getPort(unlimitedGateway);

            for (let i = 0; i < 5; i++) {
                expect((await httpGet(port)).status).toBe(426);
            }
        } finally {
            unlimitedManager.unload();
        }
    }, 15000);
});
