import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        loadHandlers: true
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("InteractionDispatcher", () => {
    test("skips bot interactions", async () => {
        const execute = vi.spyOn(runtime.client.interactionHandler, "execute").mockResolvedValue(false);
        const dispatcher = runtime.client.interactionDispatcher;

        const interaction = { user: { id: "bot-1", bot: true } };

        expect(dispatcher.shouldProcess(interaction)).toBe(false);

        await dispatcher.processCreate(interaction);
        expect(execute).not.toHaveBeenCalled();
    });

    test("routes interaction event to interaction handler", async () => {
        const execute = vi.spyOn(runtime.client.interactionHandler, "execute").mockResolvedValue(true);
        const dispatcher = runtime.client.interactionDispatcher;

        const interaction = { user: { id: "user-1", bot: false } };

        expect(dispatcher.shouldProcess(interaction)).toBe(true);

        const result = await dispatcher.processCreate(interaction);
        expect(execute).toHaveBeenCalledWith(interaction);
        expect(result).toBe(true);
    });
});
