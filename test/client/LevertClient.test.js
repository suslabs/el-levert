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

function createGate() {
    let release;
    const pending = new Promise(resolve => {
        release = resolve;
    });
    return { pending, release };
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

    test("waits for the managers and Discord login in startup order", async () => {
        const managers = createGate();
        const login = createGate();
        const order = [];

        const client = Object.assign(Object.create(LevertClient.prototype), {
            _started: false,
            config: {},
            logger: { info: vi.fn() },
            reminderManager: { startSendLoop: () => order.push("reminders") },
            _setOtherConfigs: vi.fn(),
            _loadManagers: () => {
                order.push("managers");
                return managers.pending;
            },
            _loadHandlers: () => order.push("handlers"),
            _loadEvents: async () => order.push("events"),
            _loadVMs: () => order.push("VMs"),
            login: () => {
                order.push("login");
                return login.pending;
            },
            _setActivityFromConfig: async () => order.push("activity"),
            _addDiscordTransports: vi.fn(),
            _logStartedTime: () => 0,
            _setupGatewayManager: vi.fn(),
            _setupInputManager: vi.fn()
        });

        const started = client._startBot();

        try {
            await vi.waitFor(() => expect(order).toEqual(["managers"]));
            managers.release();

            await vi.waitFor(() => expect(order).toEqual(["managers", "handlers", "events", "VMs", "login"]));
            expect(client.started).toBe(false);
        } finally {
            managers.release();
            login.release();
        }

        await expect(started).resolves.toBe(0);
        expect(order).toEqual(["managers", "handlers", "events", "VMs", "login", "activity", "reminders"]);
        expect(client.started).toBe(true);
    });

    test("awaits manager teardown and Discord logout around the synchronous stages", async () => {
        const managers = createGate();
        const logout = createGate();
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
                return managers.pending;
            },
            unloadComponents: type => {
                order.push(type);
            },
            logout: () => {
                order.push("logout");
                return logout.pending;
            },
            _logStoppedTime: () => 0
        });

        const stopped = client._stopBot();
        try {
            expect(order).toEqual(["handlers", "VMs", "managers"]);
            managers.release();

            await vi.waitFor(() => expect(order).toEqual(["handlers", "VMs", "managers", "logout"]));
            expect(client.started).toBe(true);
        } finally {
            managers.release();
            logout.release();
        }

        await expect(stopped).resolves.toBe(0);
        expect(client.started).toBe(false);
    });

    test("resets the shared MessageHandler rate limiter when unloading handlers", async () => {
        const { default: MessageHandler } = await import("../../src/handlers/discord/MessageHandler.js"),
            resetSpy = vi.spyOn(MessageHandler, "resetRateLimiter");

        const client = Object.assign(Object.create(LevertClient.prototype), {
            unloadComponents: vi.fn(),
            _unloadMessageDispatcher: vi.fn(),
            _unloadInteractionDispatcher: vi.fn()
        });

        client._unloadHandlers();
        expect(resetSpy).toHaveBeenCalledOnce();
    });

    test("unloads components in reverse priority order", () => {
        const order = [],
            groupInfo = {
                collectionName: "managers",
                orderedName: "managerList",
                loaded: true
            };

        const client = Object.assign(Object.create(LevertClient.prototype), {
            components: new Map([["manager", groupInfo]]),
            managers: {
                serverManager: { unload: () => order.push("serverManager") },
                gatewayManager: { unload: () => order.push("gatewayManager") }
            },
            managerList: []
        });

        client.unloadComponents("managers", { showLogMessages: false });
        expect(order).toEqual(["gatewayManager", "serverManager"]);
        expect(client.components.has("manager")).toBe(false);
    });
});
