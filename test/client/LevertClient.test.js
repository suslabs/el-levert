import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

let runtime;

function createGate() {
    let release;
    const pending = new Promise(resolve => {
        release = resolve;
    });
    return { pending, release };
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("LevertClient", () => {
    test("releases startup resources, retries and drains observed users across restart", async () => {
        const client = runtime.client;
        Object.assign(client.config, { enableEval: false, enableReminders: false, enablePermissions: false });
        const failure = new TypeError("login rejected");
        vi.spyOn(client, "login").mockRejectedValueOnce(failure).mockResolvedValue();

        const initial = client.client;
        await expect(client._startBot()).rejects.toBe(failure);
        expect(client.components.size).toBe(0);
        expect(client.userManager).toBeUndefined();
        expect(initial.listenerCount("userUpdate")).toBe(0);

        await client._startBot();
        const first = client.userManager;
        const account = { id: "100000000000000021", username: "ada.n", globalName: null, bot: false };
        first.observe(account);
        await client._restartBot();
        expect(first._loop.running).toBe(false);
        expect(first.user_db).toBeUndefined();
        expect(client.client.listenerCount("userUpdate")).toBe(1);
        expect(await client.userManager.user_db.findByName(account.username)).toMatchObject([{ id: account.id }]);
        await client._stopBot();
        expect(client.components.size).toBe(0);
    });

    test("lifecycle calls noop when already locked or in the wrong state", async () => {
        const client = runtime.client,
            startBot = vi.spyOn(client, "_startBot").mockResolvedValue(0),
            stopBot = vi.spyOn(client, "_stopBot").mockResolvedValue(0),
            restartBot = vi.spyOn(client, "_restartBot").mockResolvedValue(0);

        client._lifecycle.startLock = true;

        await expect(client.start()).resolves.toBeUndefined();
        expect(startBot).not.toHaveBeenCalled();

        await expect(client.stop()).resolves.toBeUndefined();
        expect(stopBot).not.toHaveBeenCalled();

        await expect(client.restart()).resolves.toBeUndefined();
        expect(restartBot).not.toHaveBeenCalled();
    });

    test("loads the handler group and builds both dispatchers synchronously", () => {
        const client = runtime.client,
            order = [];

        vi.spyOn(client, "loadComponents").mockImplementation(() => order.push("handlers"));
        vi.spyOn(client, "_loadMessageDispatcher").mockImplementation(() => order.push("message"));
        vi.spyOn(client, "_loadInteractionDispatcher").mockImplementation(() => order.push("interaction"));

        expect(client._loadHandlers()).toBeUndefined();
        expect(order).toEqual(["handlers", "message", "interaction"]);
    });

    test("waits for the managers and Discord login in startup order", async () => {
        const ReminderManager = (await import("../../src/managers/database/ReminderManager.js")).default,
            client = runtime.client;

        const managers = createGate(),
            login = createGate(),
            order = [];

        client.reminderManager = new ReminderManager(true);
        vi.spyOn(client.reminderManager, "startSendLoop").mockImplementation(() => order.push("reminders"));

        vi.spyOn(client, "_setOtherConfigs").mockImplementation(() => {});
        vi.spyOn(client, "_loadManagers").mockImplementation(() => {
            order.push("managers");
            return managers.pending;
        });
        vi.spyOn(client, "_loadHandlers").mockImplementation(() => order.push("handlers"));
        vi.spyOn(client, "_loadEvents").mockImplementation(async () => order.push("events"));
        vi.spyOn(client, "_loadVMs").mockImplementation(() => order.push("VMs"));
        vi.spyOn(client, "login").mockImplementation(() => {
            order.push("login");
            return login.pending;
        });
        vi.spyOn(client, "_setActivityFromConfig").mockImplementation(async () => order.push("activity"));
        vi.spyOn(client, "_addDiscordTransports").mockImplementation(() => {});
        vi.spyOn(client, "_logStartedTime").mockReturnValue(0);
        vi.spyOn(client, "_setupGatewayManager").mockImplementation(() => {});
        vi.spyOn(client, "_setupInputManager").mockImplementation(() => {});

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
        const client = runtime.client,
            managers = createGate(),
            logout = createGate(),
            order = [];

        client._started = true;
        vi.spyOn(client, "_disableInputManager").mockImplementation(() => {});
        vi.spyOn(client, "_disableGatewayManager").mockImplementation(() => {});
        vi.spyOn(client, "_removeDiscordTransports").mockImplementation(() => {});
        vi.spyOn(client, "_unloadEvents").mockImplementation(() => {});
        vi.spyOn(client, "_unloadHandlers").mockImplementation(() => order.push("handlers"));
        vi.spyOn(client, "_unloadManagers").mockImplementation(() => {
            order.push("managers");
            return managers.pending;
        });
        vi.spyOn(client, "unloadComponents").mockImplementation(type => order.push(type));
        vi.spyOn(client, "logout").mockImplementation(() => {
            order.push("logout");
            return logout.pending;
        });
        vi.spyOn(client, "_logStoppedTime").mockReturnValue(0);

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
        const MessageHandler = (await import("../../src/handlers/discord/MessageHandler.js")).default,
            client = runtime.client,
            resetSpy = vi.spyOn(MessageHandler, "resetRateLimiter");

        vi.spyOn(client, "unloadComponents").mockImplementation(() => {});
        vi.spyOn(client, "_unloadMessageDispatcher").mockImplementation(() => {});
        vi.spyOn(client, "_unloadInteractionDispatcher").mockImplementation(() => {});

        client._unloadHandlers();
        expect(resetSpy).toHaveBeenCalledOnce();
    });

    test("unloads components in reverse priority order", async () => {
        const Manager = (await import("../../src/managers/Manager.js")).default,
            client = runtime.client,
            order = [];

        class ServerStubManager extends Manager {
            static $name = "serverStub";
            static loadPriority = 1;

            load() {}

            unload() {
                order.push("serverManager");
            }
        }

        class GatewayStubManager extends Manager {
            static $name = "gatewayStub";
            static loadPriority = 2;

            load() {}

            unload() {
                order.push("gatewayManager");
            }
        }

        await client.loadComponents(
            "managers",
            {
                serverStub: ServerStubManager,
                gatewayStub: GatewayStubManager
            },
            {
                serverStub: [true],
                gatewayStub: [true]
            },
            {
                showLogMessages: false,
                showLoadingMessages: false
            }
        );

        client.unloadComponents("managers", { showLogMessages: false });
        expect(order).toEqual(["gatewayManager", "serverManager"]);
        expect(client.components.has("manager")).toBe(false);
    });

    test("unloads a failed component with error logging and unwinds loaded ones", async () => {
        const Manager = (await import("../../src/managers/Manager.js")).default,
            client = runtime.client,
            events = [],
            loadError = new TypeError("load boom"),
            unloadError = new TypeError("unload boom"),
            errorSpy = vi.spyOn(client.logger, "error").mockImplementation(() => client.logger);

        class FirstManager extends Manager {
            static $name = "first";
            static loadPriority = 1;

            load() {
                events.push("first:load");
            }

            unload() {
                events.push("first:unload");
            }
        }

        class FailingManager extends Manager {
            static $name = "failing";
            static loadPriority = 2;

            async load() {
                events.push("failing:load");
                throw loadError;
            }

            async unload() {
                events.push("failing:unload");
                throw unloadError;
            }
        }

        await expect(
            client.loadComponents(
                "managers",
                { first: FirstManager, failing: FailingManager },
                { first: [true], failing: [true] },
                { showLogMessages: false, showLoadingMessages: false }
            )
        ).rejects.toBe(loadError);

        expect(events).toEqual(["first:load", "failing:load", "failing:unload", "first:unload"]);
        expect(client.components.has("manager")).toBe(false);
        expect(errorSpy).toHaveBeenCalledWith("Failed to load manager: failing.", loadError);
        expect(errorSpy).toHaveBeenCalledWith('Could not unload failed manager "failing":', unloadError);
    });

    test("unloads a synchronously failing component and preserves sync return", async () => {
        const Manager = (await import("../../src/managers/Manager.js")).default,
            client = runtime.client,
            events = [],
            loadError = new TypeError("sync boom");

        vi.spyOn(client.logger, "error").mockImplementation(() => client.logger);

        class FirstSyncManager extends Manager {
            static $name = "firstSync";
            static loadPriority = 1;

            load() {
                events.push("first:load");
            }

            unload() {
                events.push("first:unload");
            }
        }

        class FailingSyncManager extends Manager {
            static $name = "failingSync";
            static loadPriority = 2;

            load() {
                events.push("failing:load");
                throw loadError;
            }

            unload() {
                events.push("failing:unload");
            }
        }

        expect(() =>
            client.loadComponents(
                "managers",
                { firstSync: FirstSyncManager, failingSync: FailingSyncManager },
                { firstSync: [true], failingSync: [true] },
                { showLogMessages: false, showLoadingMessages: false }
            )
        ).toThrow(loadError);

        expect(events).toEqual(["first:load", "failing:load", "failing:unload", "first:unload"]);
        expect(client.components.has("manager")).toBe(false);
    });
});
