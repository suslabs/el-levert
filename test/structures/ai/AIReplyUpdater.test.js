import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime, AIReplyUpdater;

function createContext() {
    const sent = [];

    return {
        sent,
        isInteraction: false,
        deferReply: async () => sent.push(["defer"]),
        reply: async data => (sent.push(["reply", data]), "msg"),
        update: async data => (sent.push(["update", data]), "msg"),
        edit: async data => (sent.push(["edit", data]), "msg")
    };
}

beforeAll(async () => {
    runtime = await createRuntime({ loadManagers: false, loadVMs: false });
    AIReplyUpdater = (await import("../../../src/structures/ai/AIReplyUpdater.js")).default;
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("AIReplyUpdater", () => {
    test("replies once, then coalesces rapid updates into one edit with the latest payload", async () => {
        const ctx = createContext(),
            updater = new AIReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));

        updater.update("a");
        updater.update("b");

        await vi.advanceTimersByTimeAsync(AIReplyUpdater.minInterval - 1);
        expect(ctx.sent).toEqual([["defer"], ["reply", "start"]]);

        await vi.advanceTimersByTimeAsync(1);
        expect(ctx.sent).toEqual([["defer"], ["reply", "start"], ["edit", "b"]]);
    });

    test("finish drops pending updates and returns the final message", async () => {
        const ctx = createContext(),
            updater = new AIReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));
        updater.update("a");

        await expect(updater.finish("done")).resolves.toBe("msg");
        await vi.advanceTimersByTimeAsync(AIReplyUpdater.minInterval * 2);

        expect(ctx.sent).toEqual([["defer"], ["reply", "start"], ["edit", "done"]]);
    });

    test("finishes after a provisional edit fails", async () => {
        const ctx = createContext(),
            updater = new AIReplyUpdater(ctx);

        const err = new Error("Discord progress edit failed");
        const warn = vi.spyOn(runtime.client.logger, "warn");
        vi.spyOn(ctx, "edit").mockRejectedValueOnce(err);

        await updater.start(() => ctx.reply("start"));
        updater.update("in progress");
        await vi.advanceTimersByTimeAsync(AIReplyUpdater.minInterval);

        await expect(updater.finish("done")).resolves.toBe("msg");
        expect(warn).toHaveBeenCalledWith("Could not update AI progress:", err);
        expect(ctx.sent).toEqual([["defer"], ["reply", "start"], ["edit", "done"]]);
    });

    test("updates interactions through their deferred reply", async () => {
        const ctx = { ...createContext(), isInteraction: true },
            updater = new AIReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));
        await updater.finish("done");

        expect(ctx.sent).toEqual([["defer"], ["reply", "start"], ["update", "done"]]);
    });

    test("sends the final edit through the click while progress uses the original context", async () => {
        const ctx = createContext();
        const click = { ...createContext(), isInteraction: true };
        const updater = new AIReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));
        updater.update("in progress");
        await vi.advanceTimersByTimeAsync(AIReplyUpdater.minInterval);
        updater.update("pending");

        await expect(updater.finish("cancelled", click)).resolves.toBe("msg");
        await vi.advanceTimersByTimeAsync(AIReplyUpdater.minInterval * 2);

        expect(ctx.sent).toEqual([["defer"], ["reply", "start"], ["edit", "in progress"]]);
        expect(click.sent).toEqual([["update", "cancelled"]]);
    });
});
