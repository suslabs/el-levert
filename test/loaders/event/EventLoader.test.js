import { EventEmitter } from "node:events";

import { afterEach, describe, expect, test, vi } from "vitest";

import "../../../setupGlobals.js";

import DirectoryLoader from "../../../src/loaders/DirectoryLoader.js";
import EventLoader from "../../../src/loaders/event/EventLoader.js";
import { LoadStatus } from "../../../src/loaders/LoadStatus.js";
import BotEvent from "../../../src/structures/BotEvent.js";
import { createSilentLogger } from "../../helpers/runtimeHarness.js";

let logger = null;

afterEach(() => {
    logger?.end();
    logger = null;
    vi.restoreAllMocks();
});

describe("EventLoader", () => {
    test("wraps, registers, and removes event listeners", () => {
        logger = createSilentLogger();

        const client = new EventEmitter(),
            event = new BotEvent({
                name: "ready",
                listener: () => {}
            }),
            registerSpy = vi.spyOn(event, "register"),
            unregisterSpy = vi.spyOn(event, "unregister");

        const loader = new EventLoader(".", client, logger, {
            wrapEvents: true,
            wrapFunc: listener => listener
        });

        loader.data = new Map([["ready", event]]);
        vi.spyOn(loader, "deleteAllData").mockImplementation(() => {});

        expect(loader._getEvents()).toEqual([event]);
        loader._wrapEvents();
        loader._registerEvents();
        loader.removeListeners();

        expect(registerSpy).toHaveBeenCalledWith(client);
        expect(unregisterSpy).toHaveBeenCalled();
    });
});

describe("Merged Branch Coverage", () => {
    describe("EventLoader branches", () => {
        test("returns failed loads immediately and exposes loading messages", async () => {
            const loader = new EventLoader(".", {}, null);
            const loadSpy = vi.spyOn(DirectoryLoader.prototype, "load").mockResolvedValue(LoadStatus.failed);

            await expect(loader.load()).resolves.toEqual([null, LoadStatus.failed]);
            expect(loader.getLoadingMessage()).toBe("Loading events...");
            expect(loader.getLoadedMessage()).toBe("Loaded events successfully.");

            loadSpy.mockRestore();
        });

        test("reuses cached events and warns when wrapping is misconfigured", () => {
            logger = createSilentLogger();

            const event = new BotEvent({
                name: "ready",
                listener: () => "listener"
            });

            const loader = new EventLoader(".", new EventEmitter(), logger, {
                wrapEvents: true
            });

            loader.events = [event];
            const failureSpy = vi.spyOn(loader, "failure").mockImplementation(() => {});

            expect(loader._getEvents()).toBe(loader.events);

            loader._wrapEvent(event);

            expect(failureSpy).toHaveBeenCalledWith("Couldn't wrap event: ready", undefined, "warn");
            expect(event.listener()).toBe("listener");
        });
    });
});
