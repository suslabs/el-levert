import { EventEmitter } from "node:events";

import { afterEach, describe, expect, test, vi } from "vitest";

const mockServerManager = {
    create: vi.fn(),
    destroy: vi.fn()
};

const mockLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
};

vi.mock("../../../src/LevertClient.js", () => ({
    getClient: () => ({ serverManager: mockServerManager }),
    getLogger: () => mockLogger
}));

import GatewayServer from "../../../src/gateway/GatewayServer.js";
import GatewayManager from "../../../src/managers/misc/GatewayManager.js";

afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe("GatewayManager lifecycle", () => {
    test("creates, binds, and destroys its gateway server through ServerManager", () => {
        vi.useFakeTimers();

        const server = Object.assign(new EventEmitter(), {
            name: "gateway",
            sockets: new Set(),
            start: vi.fn(),
            stop: vi.fn()
        });

        mockServerManager.create.mockReturnValue(server);

        const manager = new GatewayManager(true, "127.0.0.1", 0);

        manager.active = true;
        expect(mockServerManager.create).toHaveBeenCalledWith(GatewayServer, ["127.0.0.1", 0, manager.options]);
        expect(server.start).toHaveBeenCalledOnce();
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
        expect(mockServerManager.destroy).toHaveBeenCalledWith(server);
        expect(manager.gatewayServer).toBeNull();
        expect(socket.identifyTimeout).toBeNull();
        expect(server.listenerCount("connection")).toBe(0);
        expect(server.listenerCount("message")).toBe(0);
        expect(server.listenerCount("close")).toBe(0);
        expect(server.listenerCount("error")).toBe(0);
        expect(server.listenerCount("server_error")).toBe(0);

        manager.active = true;
        expect(server.listenerCount("connection")).toBe(1);
        expect(server.listenerCount("server_error")).toBe(1);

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
