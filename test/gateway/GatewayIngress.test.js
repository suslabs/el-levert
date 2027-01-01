import http from "node:http";
import net from "node:net";

import { afterEach, describe, expect, test, vi } from "vitest";
import { WebSocket } from "ws";

import "../../setupGlobals.js";

import Util from "../../src/util/Util.js";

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

    test("manages create/register/start/stop/destroy lifecycle and shared IPv4-mapped buckets", async () => {
        const { default: ServerManager } = await import("../../src/managers/misc/ServerManager.js"),
            { default: Server } = await import("../../src/server/Server.js");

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
            expect(manager.start(FakeServer)).toBe(server);
            expect(server.running).toBe(true);
            expect(manager.destroy("missing")).toBeNull();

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

    test("shares ServerManager across GatewayServer and InspectorServer and returns 426/400/404/429", async () => {
        runtime = await createRuntime({
            loadManagers: true,
            loadVMs: false,
            config: {
                features: { websocket: true },
                server: {
                    host: "127.0.0.1",
                    websocketPort: 0,
                    rateLimit: 5,
                    rateLimitWindow: 2 * Util.durationMillis.second
                }
            }
        });

        const { default: GatewayServer } = await import("../../src/gateway/GatewayServer.js"),
            { default: InspectorServer } = await import("../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            { default: InspectorModes } = await import("../../src/vm/isolated-vm/inspector/InspectorModes.js");

        const serverManager = runtime.client.serverManager,
            gatewayManager = runtime.client.gatewayManager;

        gatewayManager.active = true;

        const gateway = gatewayManager.gatewayServer,
            inspector = serverManager.create(InspectorServer, ["127.0.0.1", 0, { mode: InspectorModes.user }], {
                start: true
            });

        try {
            await Promise.all([waitListening(gateway.httpServer), waitListening(inspector.httpServer)]);

            const gwPort = getPort(gateway),
                inspectorPort = getPort(inspector),
                session = inspector.createUserSession({ userId: "ingress-user" });

            const upgradeReq = await httpGet(gwPort, "/");
            expect(upgradeReq.status).toBe(426);
            expect(upgradeReq.headers.upgrade).toBe("websocket");

            const ws = new WebSocket(`ws://127.0.0.1:${gwPort}`);
            await new Promise((resolve, reject) => {
                ws.once("open", resolve);
                ws.once("error", reject);
            });
            ws.close();

            const inactiveRes = await httpGet(inspectorPort, `/${session.uuid}/json/list`);
            expect(inactiveRes.status).toBe(404);

            const badReq = await rawRequest(
                inspectorPort,
                `GET //evil.test/${session.uuid}/json/list HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`
            );
            expect(badReq).toContain("400 Bad Request");

            session.openTicket(5000);
            const activeRes = await httpGet(inspectorPort, `/${session.uuid}/json/list`);
            expect(activeRes.status).toBe(200);
            expect(activeRes.headers["cache-control"]).toBe("no-store");

            const gwHttp429 = await httpGet(gwPort, "/");
            expect(gwHttp429.status).toBe(429);
            expect(Number(gwHttp429.headers["retry-after"])).toBeGreaterThanOrEqual(1);

            const inspectorHttp429 = await httpGet(inspectorPort, `/${session.uuid}/json/list`);
            expect(inspectorHttp429.status).toBe(429);
            expect(Number(inspectorHttp429.headers["retry-after"])).toBeGreaterThanOrEqual(1);

            const gwUpgrade429 = await rawRequest(
                gwPort,
                "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
            );
            expect(gwUpgrade429).toContain("429 Too Many Requests");
            expect(gwUpgrade429).toMatch(/Retry-After:\s*[1-9]\d*/i);

            const inspectorUpgrade429 = await rawRequest(
                inspectorPort,
                `GET /${session.uuid} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
            );
            expect(inspectorUpgrade429).toContain("429 Too Many Requests");
            expect(inspectorUpgrade429).toMatch(/Retry-After:\s*[1-9]\d*/i);

            serverManager.unload();
            expect(gateway.running).toBe(false);
            expect(inspector.running).toBe(false);

            serverManager.load();
            const restarted = serverManager.create(GatewayServer, ["127.0.0.1", 0], { start: true });
            await waitListening(restarted.httpServer);

            const afterReload = await httpGet(getPort(restarted), "/");
            expect(afterReload.status).toBe(426);
        } finally {
            serverManager.destroy("inspector");
            gatewayManager.active = false;
        }
    });

    test("shares one bucket across IPv4 and dual-stack IPv4-mapped peers over real TCP", async () => {
        runtime = await createRuntime({
            loadManagers: false,
            loadVMs: false,
            config: {
                server: {
                    rateLimit: 1,
                    rateLimitWindow: 5000
                }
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
                server: {
                    rateLimit: 1,
                    rateLimitWindow: 200
                }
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
