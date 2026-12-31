import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import net from "node:net";

import ivm from "isolated-vm";

import createProtocolClient from "../../../helpers/inspectorHarness.js";
import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";

let runtime, InspectorModes;

beforeAll(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });
    InspectorModes = (await import("../../../../src/vm/isolated-vm/inspector/InspectorModes.js")).default;
});

afterAll(async () => {
    await new Promise(resolve => setImmediate(resolve));
    await cleanupRuntime(runtime);
});

function rawRequest(port, rawPayload) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(port, "127.0.0.1", () => {
            socket.write(rawPayload);
        });

        let raw = "";
        socket.on("data", chunk => (raw += String(chunk)));
        socket.on("end", () => resolve(raw));
        socket.on("close", () => resolve(raw));
        socket.on("error", reject);
    });
}

async function getOpenPort() {
    return await new Promise((resolve, reject) => {
        const server = net.createServer();

        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();

            server.close(err => {
                if (err) {
                    reject(err);
                } else {
                    resolve(port);
                }
            });
        });
    });
}

async function waitForServer(url) {
    for (let i = 0; i < 50; i++) {
        try {
            const res = await fetch(url);

            if (res.status < 500) {
                return;
            }
        } catch {}

        await new Promise(resolve => setTimeout(resolve, 20));
    }

    throw new Error("Inspector server did not start in time");
}

async function createInspectorContext(label, sendReply) {
    const { default: IsolateInspector } = await import("../../../../src/vm/isolated-vm/inspector/IsolateInspector.js");
    const isolate = new ivm.Isolate({
            inspector: true
        }),
        context = await isolate.createContext({
            inspector: true
        }),
        inspector = new IsolateInspector(true, {
            connectTimeout: 250,
            sendReply
        });

    await context.global.set("global", context.global.derefInto());
    await context.eval(`globalThis.__inspectorLabel = ${JSON.stringify(label)}`);

    inspector.create(isolate);

    return {
        inspector,

        dispose() {
            inspector.dispose();
            context.release();

            if (!isolate.isDisposed) {
                isolate.dispose();
            }
        }
    };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("InspectorServer", () => {
    test("publishes root node inspector metadata in console mode and routes protocol traffic", async () => {
        const { default: InspectorServer } =
                await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.console
            }),
            baseUrl = `http://127.0.0.1:${port}`;

        server.start();
        await waitForServer(`${baseUrl}/json/version`);

        const session = server.getConsoleSession(),
            inspectorContext = await createInspectorContext("console", session.sendReply);

        try {
            session.pushContext(inspectorContext);

            const versionRes = await fetch(`${baseUrl}/json/version`),
                listRes = await fetch(`${baseUrl}/json/list`),
                version = await versionRes.json(),
                list = await listRes.json();

            expect(versionRes.headers.get("cache-control")).toBe("no-store");
            expect(listRes.headers.get("cache-control")).toBe("no-store");

            expect(version).toMatchObject({
                Browser: `node.js/${process.version}`,
                "Protocol-Version": "1.1"
            });

            expect(list).toHaveLength(1);
            expect(list[0]).toMatchObject({
                id: session.uuid,
                title: `Test Bot[${process.pid}]`,
                type: "node"
            });
            expect(list[0].webSocketDebuggerUrl).toContain(`/${session.uuid}`);
            expect(server.inspectorUrl).toContain(`127.0.0.1%3A${port}%2F${session.uuid}`);

            const client = createProtocolClient(list[0].webSocketDebuggerUrl);

            try {
                await client.open();
                expect(await client.evaluate("globalThis.__inspectorLabel")).toBe("console");

                const nestedContext = await createInspectorContext("nested", session.sendReply);

                try {
                    session.pushContext(nestedContext);
                    expect(await client.evaluate("globalThis.__inspectorLabel")).toBe("nested");
                } finally {
                    session.popContext(nestedContext);
                    nestedContext.dispose();
                }

                expect(await client.evaluate("globalThis.__inspectorLabel")).toBe("console");
            } finally {
                client.close();
            }
        } finally {
            session.popContext(inspectorContext);
            inspectorContext.dispose();
            server.stop();
        }
    });

    test("scopes user inspector discovery to per-session uuid paths", async () => {
        const { default: InspectorServer } =
                await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.user
            }),
            baseUrl = `http://127.0.0.1:${port}`;

        server.start();
        await waitForServer(baseUrl);

        const sessionA = server.createUserSession({
                title: "user-a",
                userId: "user-a"
            }),
            sessionB = server.createUserSession({
                title: "user-b",
                userId: "user-b"
            }),
            contextA = await createInspectorContext("alpha", sessionA.sendReply),
            contextB = await createInspectorContext("beta", sessionB.sendReply);

        try {
            sessionA.pushContext(contextA);
            sessionB.pushContext(contextB);

            expect((await fetch(`${baseUrl}/${sessionA.uuid}/json/list`)).status).toBe(404);
            expect((await fetch(`${baseUrl}/${sessionA.uuid}/json/version`)).status).toBe(404);

            sessionA.openTicket(5000);
            sessionB.openTicket(5000);

            const rootRes = await fetch(`${baseUrl}/json/list`);
            expect(rootRes.status).toBe(404);

            const listARes = await fetch(`${baseUrl}/${sessionA.uuid}/json/list`),
                listBRes = await fetch(`${baseUrl}/${sessionB.uuid}/json/list`),
                listA = await listARes.json(),
                listB = await listBRes.json();

            expect(listARes.headers.get("cache-control")).toBe("no-store");
            expect(listBRes.headers.get("cache-control")).toBe("no-store");

            expect(listA).toHaveLength(1);
            expect(listB).toHaveLength(1);

            expect(listA[0].id).toBe(sessionA.uuid);
            expect(listB[0].id).toBe(sessionB.uuid);
            expect(listA[0]).not.toHaveProperty("devtoolsFrontendUrl");
            expect(listA[0]).not.toHaveProperty("devtoolsFrontendUrlCompat");

            expect(JSON.stringify(listA)).not.toContain(sessionB.uuid);
            expect(JSON.stringify(listB)).not.toContain(sessionA.uuid);

            const spoofedRaw = await rawRequest(
                port,
                `GET /${sessionA.uuid}/json/list HTTP/1.1\r\nHost: evil.test:9999\r\nConnection: close\r\n\r\n`
            );
            expect(spoofedRaw).toContain(`ws://127.0.0.1:${port}/${sessionA.uuid}`);
            expect(spoofedRaw).not.toContain("evil.test");

            const badHttp = await rawRequest(
                port,
                `GET //evil.test/${sessionA.uuid}/json/list HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`
            );
            expect(badHttp).toContain("400 Bad Request");
            const absHttp = await rawRequest(
                port,
                `GET http://evil.test/${sessionA.uuid}/json/list HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`
            );
            expect(absHttp).toContain("400 Bad Request");
            const badUpgrade = await rawRequest(
                port,
                `GET //evil.test/${sessionA.uuid} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
            );
            expect(badUpgrade).toContain("400 Bad Request");

            const failedHandshake = await rawRequest(
                port,
                `GET /${sessionA.uuid} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n\r\n`
            );
            expect(failedHandshake).toContain("400 Bad Request");
            expect(sessionA.isTicketEligible()).toBe(true);

            const client = createProtocolClient(listA[0].webSocketDebuggerUrl);

            try {
                await client.open();
                expect(await client.evaluate("globalThis.__inspectorLabel")).toBe("alpha");

                expect((await fetch(`${baseUrl}/${sessionA.uuid}/json/list`)).status).toBe(404);
                const replayUpgrade = await rawRequest(
                    port,
                    `GET /${sessionA.uuid} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`
                );
                expect(replayUpgrade).toContain("404 Not Found");
            } finally {
                client.close();
            }

            await expect(
                fetch(`${baseUrl}/missing-session/json/list`).then(async res => ({
                    body: await res.text(),
                    status: res.status
                }))
            ).resolves.toMatchObject({
                body: "404 Not Found",
                status: 404
            });
        } finally {
            sessionA.popContext(contextA);
            sessionB.popContext(contextB);

            contextA.dispose();
            contextB.dispose();

            server.stop();
        }
    });

    test("rejects a second active user session for the same user", async () => {
        const { default: InspectorServer } =
                await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.user
            });

        server.start();

        try {
            server.createUserSession({
                userId: "user-a"
            });

            expect(() =>
                server.createUserSession({
                    userId: "user-a"
                })
            ).toThrow("User already has an active inspector session.");

            const badReqRes = await new Promise((resolve, reject) => {
                const socket = net.connect(port, "127.0.0.1", () => {
                    socket.write("GET /json/list HTTP/1.1\r\nHost: invalid host header\r\nConnection: close\r\n\r\n");
                });

                let raw = "";
                socket.on("data", chunk => (raw += String(chunk)));
                socket.on("end", () => resolve(raw));
                socket.on("error", reject);
            });

            expect(badReqRes).toContain("404 Not Found");
        } finally {
            server.stop();
        }
    });

    test("destroys tracked HTTP keep-alive sockets on close", async () => {
        const { default: InspectorServer } =
                await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.console
            });

        server.start();
        await waitForServer(`http://127.0.0.1:${port}/json/version`);

        const before = server._httpSockets.size,
            socket = net.connect(port, "127.0.0.1");

        await new Promise(resolve => socket.once("connect", resolve));
        await vi.waitFor(() => expect(server._httpSockets.size).toBe(before + 1));

        const closed = new Promise(resolve => socket.once("close", resolve));
        server.stop();

        await closed;
        expect(server._httpSockets.size).toBe(0);
    });

    test("handles wildcard advertised hosts, ticket expiry, and exact uuid slot cleanup", async () => {
        const { default: InspectorServer } =
            await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js");

        const ipv4Server = new InspectorServer("0.0.0.0", 9123, { mode: InspectorModes.user }),
            ipv6Server = new InspectorServer("::", 9124, { mode: InspectorModes.user }),
            ipv6LongServer = new InspectorServer("::0", 9125, { mode: InspectorModes.user }),
            ipv6BracketedServer = new InspectorServer("[::]", 9126, { mode: InspectorModes.user }),
            ipv6ExpandedServer = new InspectorServer("0000:0000:0000:0000:0000:0000:0000:0000", 9127, {
                mode: InspectorModes.user
            });

        expect(ipv4Server._getAdvertisedHost()).toBe("127.0.0.1:9123");
        expect(ipv6Server._getAdvertisedHost()).toBe("[::1]:9124");
        expect(ipv6LongServer._getAdvertisedHost()).toBe("[::1]:9125");
        expect(ipv6BracketedServer._getAdvertisedHost()).toBe("[::1]:9126");
        expect(ipv6ExpandedServer._getAdvertisedHost()).toBe("[::1]:9127");

        const port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.user
            });

        server.start();

        try {
            const stale = server.createUserSession({ userId: "user-1" });
            stale.openTicket(50);
            expect(server.getSessionInfo(stale).connectTimeout).toBe(50);
            expect(server.getSessionInfo(stale)).not.toHaveProperty("devtoolsUrl");

            const waitPromise = stale.waitForAttach();
            await expect(waitPromise).rejects.toThrow("Inspector wasn't connected in time");
            expect(stale.isTicketEligible()).toBe(false);

            const replacement = server._createSession({ mode: InspectorModes.user, userId: "user-1" });
            server._sessionUsers.set("user-1", replacement.uuid);

            server.onSessionEmpty(stale);
            expect(server._sessionUsers.get("user-1")).toBe(replacement.uuid);

            server.onSessionEmpty(replacement);
            expect(server._sessionUsers.has("user-1")).toBe(false);
        } finally {
            server.stop();
        }
    });

    test("allows only one winner when two WebSocket upgrades race for the same user ticket", async () => {
        const { default: InspectorServer } =
                await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            { WebSocket } = await import("ws"),
            port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.user
            });

        server.start();
        await waitForServer(`http://127.0.0.1:${port}`);

        const session = server.createUserSession({ userId: "racer" }),
            context = await createInspectorContext("racer", session.sendReply);

        try {
            session.pushContext(context);
            session.openTicket(5000);

            const url = `ws://127.0.0.1:${port}/${session.uuid}`,
                wsA = new WebSocket(url),
                wsB = new WebSocket(url);

            const settle = ws =>
                new Promise(resolve => {
                    let opened = false;
                    ws.once("open", () => {
                        opened = true;
                        ws.once("close", () => resolve("closed-after-open"));
                        setTimeout(() => resolve("stayed-open"), 80);
                    });
                    ws.once("unexpected-response", (_req, res) => resolve(`http-${res.statusCode}`));
                    ws.once("error", () => {
                        if (!opened) {
                            resolve("error");
                        }
                    });
                });

            const outcomes = await Promise.all([settle(wsA), settle(wsB)]);
            expect(outcomes.filter(outcome => outcome === "stayed-open")).toHaveLength(1);

            wsA.close();
            wsB.close();
        } finally {
            session.popContext(context);
            context.dispose();
            server.stop();
        }
    });

    test("waits for Debugger.enable response after upgrade and handles early disconnect or timeout", async () => {
        const { default: InspectorServer } =
                await import("../../../../src/vm/isolated-vm/inspector/InspectorServer.js"),
            { WebSocket } = await import("ws"),
            port = await getOpenPort(),
            server = new InspectorServer("127.0.0.1", port, {
                mode: InspectorModes.user
            });

        server.start();
        await waitForServer(`http://127.0.0.1:${port}`);

        try {
            const readySession = server.createUserSession({ userId: "ready-user" }),
                readyContext = await createInspectorContext("ready", readySession.sendReply);

            let ws;

            try {
                readySession.pushContext(readyContext);
                readySession.openTicket(5000);

                let settled = false;
                const waitPromise = readySession.waitForAttach().then(() => {
                    settled = true;
                });

                ws = new WebSocket(`ws://127.0.0.1:${port}/${readySession.uuid}`);
                await new Promise((resolve, reject) => {
                    ws.once("open", resolve);
                    ws.once("error", reject);
                });

                expect((await fetch(`http://127.0.0.1:${port}/${readySession.uuid}/json/list`)).status).toBe(404);
                await new Promise(resolve => setTimeout(resolve, 40));
                expect(settled).toBe(false);

                const enabled = new Promise(resolve => {
                    ws.on("message", raw => {
                        const packet = JSON.parse(raw.toString("utf8"));

                        if (packet.id === 1) {
                            resolve(packet);
                        }
                    });
                });

                ws.send(JSON.stringify({ id: 1, method: "Debugger.enable" }));
                await enabled;
                await waitPromise;
                expect(settled).toBe(true);
            } finally {
                ws?.close();
                readySession.popContext(readyContext);
                readyContext.dispose();
            }

            const dropSession = server.createUserSession({ userId: "drop-user" }),
                dropContext = await createInspectorContext("drop", dropSession.sendReply);

            try {
                dropSession.pushContext(dropContext);
                dropSession.openTicket(5000);

                const dropWait = dropSession.waitForAttach(),
                    dropWs = new WebSocket(`ws://127.0.0.1:${port}/${dropSession.uuid}`);

                await new Promise((resolve, reject) => {
                    dropWs.once("open", resolve);
                    dropWs.once("error", reject);
                });

                dropWs.close();
                await expect(dropWait).rejects.toThrow("Inspector disconnected before debugger became ready");
            } finally {
                dropSession.popContext(dropContext);
                dropContext.dispose();
            }

            const timeoutSession = server.createUserSession({ userId: "timeout-user" }),
                timeoutContext = await createInspectorContext("timeout", timeoutSession.sendReply);

            try {
                timeoutSession.pushContext(timeoutContext);
                timeoutSession.openTicket(80);

                const timeoutWait = timeoutSession.waitForAttach(),
                    timeoutWs = new WebSocket(`ws://127.0.0.1:${port}/${timeoutSession.uuid}`);

                await new Promise((resolve, reject) => {
                    timeoutWs.once("open", resolve);
                    timeoutWs.once("error", reject);
                });

                const closed = new Promise(resolve => timeoutWs.once("close", resolve));
                await expect(timeoutWait).rejects.toThrow("Inspector wasn't connected in time");
                await closed;
            } finally {
                timeoutSession.popContext(timeoutContext);
                timeoutContext.dispose();
            }
        } finally {
            server.stop();
        }
    });

    test("ignores stale socket close events and does not arm action timeout when not paused", async () => {
        const { default: InspectorSession } =
            await import("../../../../src/vm/isolated-vm/inspector/InspectorSession.js");
        const { EventEmitter } = await import("node:events");

        const makeSocket = () => {
            const socket = new EventEmitter();
            socket.readyState = 1;
            socket.close = vi.fn();
            socket.terminate = vi.fn();
            return socket;
        };

        const context = {
            inspector: {
                connected: false,
                onConnection: vi.fn(),
                onDisconnect: vi.fn(),
                sendMessage: vi.fn()
            }
        };

        const session = new InspectorSession(null, {
            mode: InspectorModes.console,
            actionTimeout: 100
        });
        session.pushContext(context);

        const socket1 = makeSocket();
        const socket2 = makeSocket();

        session.attachSocket(socket1);
        session._closeSocket();
        session.attachSocket(socket2);

        socket1.emit("close", 1000);
        expect(session._inspectorSocket).toBe(socket2);
        expect(context.inspector.onDisconnect).not.toHaveBeenCalled();

        const userSession = new InspectorSession(null, {
            mode: InspectorModes.user,
            actionTimeout: 100
        });
        userSession.resetActionTimeout();
        expect(userSession._actionTimeoutId).toBeNull();
    });
});
