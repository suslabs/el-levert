import { describe, expect, test, vi } from "vitest";

import { LevertClient } from "../../src/LevertClient.js";

function createClient() {
    return Object.assign(Object.create(LevertClient.prototype), {
        _lifecycle: {
            startLock: false,
            stopLock: false,
            restartLock: false
        },
        _started: false,
        _startedAt: -1,
        _startBot: vi.fn(),
        _stopBot: vi.fn(),
        _restartBot: vi.fn()
    });
}

describe("LevertClient", () => {
    test("lifecycle calls noop when already locked or in the wrong state", async () => {
        const client = createClient();

        client._lifecycle.startLock = true;

        await expect(client.start()).resolves.toBeUndefined();
        expect(client._startBot).not.toHaveBeenCalled();

        await expect(client.stop()).resolves.toBeUndefined();
        expect(client._stopBot).not.toHaveBeenCalled();

        await expect(client.restart()).resolves.toBeUndefined();
        expect(client._restartBot).not.toHaveBeenCalled();
    });

    test("loads the handler group and builds both dispatchers synchronously", () => {
        const order = [];
        const client = Object.assign(Object.create(LevertClient.prototype), {
            config: {},
            reactions: {},
            loadComponents: () => order.push("handlers"),
            _loadMessageDispatcher: () => order.push("message"),
            _loadInteractionDispatcher: () => order.push("interaction")
        });

        expect(client._loadHandlers()).toBeUndefined();
        expect(order).toEqual(["handlers", "message", "interaction"]);
    });

    test("awaits managers between synchronous handler and VM teardown", async () => {
        let release;
        const drained = new Promise(resolve => {
            release = resolve;
        });
        const order = [];

        const client = Object.assign(Object.create(LevertClient.prototype), {
            _started: true,
            config: {},
            logger: { info: vi.fn() },
            _disableInputManager: vi.fn(),
            _removeDiscordTransports: vi.fn(),
            _unloadEvents: vi.fn(),
            _unloadHandlers: () => {
                order.push("handlers");
            },
            _unloadManagers: () => {
                order.push("managers");
                return drained;
            },
            unloadComponents: type => {
                order.push(type);
            },
            logout: () => {
                order.push("logout");
            },
            _logStoppedTime: () => 0
        });

        const stopped = client._stopBot();
        expect(order).toEqual(["handlers", "managers"]);
        expect(client.started).toBe(true);

        release();
        await expect(stopped).resolves.toBe(0);
        expect(order).toEqual(["handlers", "managers", "VMs", "logout"]);
        expect(client.started).toBe(false);
    });
});
