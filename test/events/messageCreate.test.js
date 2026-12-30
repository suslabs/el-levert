import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        loadHandlers: true
    });
    vi.spyOn(runtime.client.messageDispatcher, "processCreate").mockResolvedValue(undefined);
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("messageCreate event", () => {
    test("passes messages to the real client message dispatcher", async () => {
        const event = (await import("../../src/events/messageCreate.js")).default;
        const msg = { id: "1" };

        await event.listener(msg);
        expect(runtime.client.messageDispatcher.processCreate).toHaveBeenCalledWith(msg);
    });
});
