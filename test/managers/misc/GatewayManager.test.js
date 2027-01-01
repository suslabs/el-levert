import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime, GatewayServer, GatewayManager, ServerManager;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            features: { websocket: true },
            server: { websocketPort: 0 }
        }
    });

    GatewayServer = (await import("../../../src/gateway/GatewayServer.js")).default;
    GatewayManager = (await import("../../../src/managers/misc/GatewayManager.js")).default;
    ServerManager = (await import("../../../src/managers/misc/ServerManager.js")).default;

    await runtime.client.loadComponents(
        "managers",
        { serverManager: ServerManager },
        { serverManager: [true] },
        { showLogMessages: false, showLoadingMessages: false }
    );
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
}, 30000);

describe("GatewayManager lifecycle", () => {
    test("creates, binds, and destroys its gateway server through ServerManager", () => {
        vi.useFakeTimers();

        const serverManager = runtime.client.serverManager,
            createSpy = vi.spyOn(serverManager, "create"),
            destroySpy = vi.spyOn(serverManager, "destroy"),
            startSpy = vi.spyOn(GatewayServer.prototype, "start").mockImplementation(() => {}),
            stopSpy = vi.spyOn(GatewayServer.prototype, "stop").mockImplementation(() => {});

        const manager = new GatewayManager(true, "127.0.0.1", 0);

        manager.active = true;
        const server = manager.gatewayServer;

        expect(createSpy).toHaveBeenCalledWith(GatewayServer, ["127.0.0.1", 0, manager.options]);
        expect(startSpy).toHaveBeenCalledOnce();
        expect(server.listenerCount("connection")).toBe(1);
        expect(server.listenerCount("message")).toBe(1);
        expect(server.listenerCount("close")).toBe(1);
        expect(server.listenerCount("error")).toBe(1);
        expect(server.listenerCount("server_error")).toBe(1);

        const socket = {
            readyState: 1,
            OPEN: 1,
            send: vi.fn(),
            close: vi.fn()
        };

        server.sockets.add(socket);
        server.emit("connection", socket, { socket: { remoteAddress: "127.0.0.1" } });
        expect(socket.identifyTimeout).toBeDefined();

        manager.active = false;
        expect(destroySpy).toHaveBeenCalledWith(server);
        expect(stopSpy).toHaveBeenCalledOnce();
        expect(manager.gatewayServer).toBeNull();
        expect(socket.identifyTimeout).toBeNull();
        expect(server.listenerCount("connection")).toBe(0);
        expect(server.listenerCount("message")).toBe(0);
        expect(server.listenerCount("close")).toBe(0);
        expect(server.listenerCount("error")).toBe(0);
        expect(server.listenerCount("server_error")).toBe(0);

        manager.active = true;
        expect(manager.gatewayServer.listenerCount("connection")).toBe(1);
        expect(manager.gatewayServer.listenerCount("server_error")).toBe(1);

        const closedSocket = { readyState: 3, send: vi.fn(), close: vi.fn() };
        manager.gatewayServer.emit("message", closedSocket, Buffer.from("{bad json"), false);
        expect(closedSocket.send).not.toHaveBeenCalled();

        manager.unload();
        expect(manager.active).toBe(false);

        manager.active = true;
        expect(manager.gatewayServer).not.toBeNull();

        manager.active = false;
    });

    test("terminates stuck websocket clients after GatewayServer closeTimeout", () => {
        vi.useFakeTimers();

        const server = new GatewayServer("127.0.0.1", 0);

        const socket = {
            readyState: 1,
            removeAllListeners: vi.fn(),
            on: vi.fn(),
            once: vi.fn(),
            close: vi.fn(),
            terminate: vi.fn()
        };

        server._running = true;
        server.websocketServer = { close: vi.fn() };
        server.sockets.add(socket);

        server.stop();

        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.terminate).not.toHaveBeenCalled();

        vi.advanceTimersByTime(GatewayServer.closeTimeout);
        expect(socket.terminate).toHaveBeenCalledOnce();
    });
});
