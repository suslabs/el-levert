import { afterEach, describe, expect, test, vi } from "vitest";

const mockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
};

vi.mock("../../../src/LevertClient.js", () => ({
    getLogger: () => mockLogger
}));

import GatewayManager from "../../../src/managers/misc/GatewayManager.js";

afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe("GatewayManager lifecycle", () => {
    test("removes gateway server listeners and clears socket timers on unload", () => {
        vi.useFakeTimers();

        const manager = new GatewayManager(true, "127.0.0.1", 0),
            startSpy = vi.spyOn(manager.gatewayServer, "start").mockImplementation(() => {}),
            stopSpy = vi.spyOn(manager.gatewayServer, "stop").mockImplementation(() => {});

        manager.active = true;
        expect(startSpy).toHaveBeenCalledOnce();
        expect(manager.gatewayServer.listenerCount("connection")).toBe(1);
        expect(manager.gatewayServer.listenerCount("message")).toBe(1);
        expect(manager.gatewayServer.listenerCount("close")).toBe(1);
        expect(manager.gatewayServer.listenerCount("error")).toBe(1);
        expect(manager.gatewayServer.listenerCount("server_error")).toBe(1);

        const socket = {
            readyState: 1,
            OPEN: 1,
            send: vi.fn(),
            close: vi.fn()
        };

        manager.gatewayServer.sockets.add(socket);
        manager.gatewayServer.emit("connection", socket, { socket: { remoteAddress: "127.0.0.1" } });
        expect(socket.identifyTimeout).toBeDefined();

        manager.active = false;
        expect(stopSpy).toHaveBeenCalledOnce();
        expect(socket.identifyTimeout).toBeNull();
        expect(manager.gatewayServer.listenerCount("connection")).toBe(0);
        expect(manager.gatewayServer.listenerCount("message")).toBe(0);
        expect(manager.gatewayServer.listenerCount("close")).toBe(0);
        expect(manager.gatewayServer.listenerCount("error")).toBe(0);
        expect(manager.gatewayServer.listenerCount("server_error")).toBe(0);

        manager.active = true;
        expect(manager.gatewayServer.listenerCount("connection")).toBe(1);
        expect(manager.gatewayServer.listenerCount("server_error")).toBe(1);

        manager.active = false;
    });

    test("terminates stuck websocket clients after GatewayServer closeTimeout", async () => {
        vi.useFakeTimers();

        const { default: GatewayServer } = await import("../../../src/gateway/GatewayServer.js"),
            server = new GatewayServer("127.0.0.1", 0);

        const socket = {
            readyState: 1,
            removeAllListeners: vi.fn(),
            once: vi.fn(),
            close: vi.fn(),
            terminate: vi.fn()
        };

        server.websocketServer = { close: vi.fn() };
        server.sockets.add(socket);

        server.stop();

        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.terminate).not.toHaveBeenCalled();

        vi.advanceTimersByTime(GatewayServer.closeTimeout);
        expect(socket.terminate).toHaveBeenCalledOnce();
    });
});
