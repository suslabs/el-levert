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

    test("waits for asynchronous handler loading before building dispatchers", async () => {
        let release;
        const ready = new Promise(resolve => {
            release = resolve;
        });

        const client = Object.assign(Object.create(LevertClient.prototype), {
            config: {},
            reactions: {},
            loadComponents: vi.fn(() => ready),
            _loadMessageDispatcher: vi.fn(),
            _loadInteractionDispatcher: vi.fn()
        });

        const loading = client._loadHandlers();
        expect(client.loadComponents).toHaveBeenCalledOnce();
        expect(client._loadMessageDispatcher).not.toHaveBeenCalled();
        expect(client._loadInteractionDispatcher).not.toHaveBeenCalled();

        release();
        await loading;
        expect(client._loadMessageDispatcher).toHaveBeenCalledOnce();
        expect(client._loadInteractionDispatcher).toHaveBeenCalledOnce();
    });

    test("waits for handler and VM unload before logging out and marking the bot stopped", async () => {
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
            },
            unloadComponents: type => {
                order.push(type);
                return drained;
            },
            logout: () => {
                order.push("logout");
            },
            _logStoppedTime: () => 0
        });

        const stopped = client._stopBot();
        await vi.waitFor(() => expect(order).toEqual(["handlers", "managers", "VMs"]));
        expect(client.started).toBe(true);

        release();
        await expect(stopped).resolves.toBe(0);
        expect(order).toEqual(["handlers", "managers", "VMs", "logout"]);
        expect(client.started).toBe(false);
    });
});
