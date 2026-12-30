import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { createDiscordInteraction, createDiscordMessage } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime, ReplyUpdater, CommandContext, InteractionContext;

function createContext(isInteraction = false) {
    const sent = [];

    const interactionContext = isInteraction
        ? new InteractionContext({
              interaction: createDiscordInteraction("test:action:session"),
              delivery: runtime.client.replyDelivery
          })
        : null;

    const ctx = new CommandContext({
        message: isInteraction ? null : createDiscordMessage("test"),
        handler: runtime.client.commandHandler,
        interactionContext
    });

    vi.spyOn(ctx, "deferReply").mockImplementation(async () => sent.push(["defer"]));
    vi.spyOn(ctx, "deferUpdate").mockImplementation(async () => sent.push(["deferUpdate"]));
    vi.spyOn(ctx, "reply").mockImplementation(async data => {
        sent.push(["reply", data]);
        return "msg";
    });
    vi.spyOn(ctx, "update").mockImplementation(async data => {
        sent.push(["update", data]);
        return "msg";
    });
    vi.spyOn(ctx, "edit").mockImplementation(async data => {
        sent.push(["edit", data]);
        return "msg";
    });

    return { ctx, sent };
}

beforeAll(async () => {
    runtime = await createRuntime({ loadManagers: false, loadVMs: false, loadHandlers: true });
    ReplyUpdater = (await import("../../../src/structures/views/ReplyUpdater.js")).default;
    CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;
    InteractionContext = (await import("../../../src/structures/interaction/InteractionContext.js")).default;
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

describe("ReplyUpdater", () => {
    test("replies once, then coalesces rapid updates into one edit with the latest payload", async () => {
        const { ctx, sent } = createContext(),
            updater = new ReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));

        updater.update("a");
        updater.update("b");

        await vi.advanceTimersByTimeAsync(ReplyUpdater.minInterval - 1);
        expect(sent).toEqual([["defer"], ["reply", "start"]]);

        await vi.advanceTimersByTimeAsync(1);
        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "b"]]);
    });

    test("evaluates lazy update callbacks only on flush with custom interval and label", async () => {
        const { ctx, sent } = createContext(),
            renderA = vi.fn(() => "a"),
            renderB = vi.fn(() => "b"),
            updater = new ReplyUpdater(ctx, { minInterval: 500, label: "job status" });

        await updater.start(() => ctx.reply("start"));

        updater.update(renderA);
        updater.update(renderB);

        expect(renderA).not.toHaveBeenCalled();
        expect(renderB).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(500);
        expect(renderA).not.toHaveBeenCalled();
        expect(renderB).toHaveBeenCalledOnce();
        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "b"]]);
    });

    test("close drops queued timers without sending another edit", async () => {
        const { ctx, sent } = createContext(),
            updater = new ReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));
        updater.update("a");
        updater.close();

        await vi.advanceTimersByTimeAsync(ReplyUpdater.minInterval * 2);
        expect(sent).toEqual([["defer"], ["reply", "start"]]);
    });

    test("finish drops pending updates and returns the final message", async () => {
        const { ctx, sent } = createContext(),
            updater = new ReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));
        updater.update("a");

        await expect(updater.finish("done")).resolves.toBe("msg");
        await vi.advanceTimersByTimeAsync(ReplyUpdater.minInterval * 2);

        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "done"]]);
    });

    test("finishes after a provisional edit fails", async () => {
        const { ctx, sent } = createContext(),
            updater = new ReplyUpdater(ctx, { label: "custom job" });

        const err = new Error("Discord progress edit failed");
        const warn = vi.spyOn(runtime.client.logger, "warn");
        ctx.edit.mockRejectedValueOnce(err);

        await updater.start(() => ctx.reply("start"));
        updater.update("in progress");
        await vi.advanceTimersByTimeAsync(ReplyUpdater.minInterval);

        await expect(updater.finish("done")).resolves.toBe("msg");
        expect(warn).toHaveBeenCalledWith("Could not update custom job:", err);
        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "done"]]);
    });

    test("updates interactions through their deferred reply and supports replace mode", async () => {
        const { ctx, sent } = createContext(true),
            updater = new ReplyUpdater(ctx, { replace: true });

        await updater.start(() => ctx.reply("start"));
        await updater.finish("done");

        expect(sent).toEqual([["deferUpdate"], ["reply", "start"], ["update", "done"]]);
    });

    test("sends the final edit through the click while progress uses the original context", async () => {
        const { ctx, sent } = createContext();
        const { ctx: click, sent: clickSent } = createContext(true);
        const updater = new ReplyUpdater(ctx);

        await updater.start(() => ctx.reply("start"));
        updater.update("in progress");
        await vi.advanceTimersByTimeAsync(ReplyUpdater.minInterval);
        updater.update("pending");

        await expect(updater.finish("cancelled", click)).resolves.toBe("msg");
        await vi.advanceTimersByTimeAsync(ReplyUpdater.minInterval * 2);

        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "in progress"]]);
        expect(clickSent).toEqual([["update", "cancelled"]]);
    });

    test("skips queued stale updates once closed while an earlier edit is still running", async () => {
        const { ctx, sent } = createContext();

        let releaseFirst;
        const firstEdit = new Promise(resolve => (releaseFirst = resolve));

        const editSpy = ctx.edit.mockImplementationOnce(async data => {
                sent.push(["edit", data]);
                await firstEdit;
                return "msg";
            }),
            updater = new ReplyUpdater(ctx, { minInterval: 100 });

        await updater.start(() => ctx.reply("start"));

        updater.update(() => "stale-1");
        await vi.advanceTimersByTimeAsync(100);
        expect(editSpy).toHaveBeenCalledOnce();

        const staleSecond = vi.fn(() => "stale-2");
        updater.update(staleSecond);
        await vi.advanceTimersByTimeAsync(100);

        const finishing = updater.finish("done");
        releaseFirst();
        await finishing;

        expect(staleSecond).not.toHaveBeenCalled();
        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "stale-1"], ["edit", "done"]]);
    });

    test("immediate updates cancel a queued timer and flush right away", async () => {
        const { ctx, sent } = createContext(),
            updater = new ReplyUpdater(ctx, { minInterval: 1500 });

        await updater.start(() => ctx.reply("start"));

        updater.update("delayed");
        updater.update("now", { immediate: true });

        await Promise.resolve();
        await Promise.resolve();
        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "now"]]);

        await vi.advanceTimersByTimeAsync(2000);
        expect(sent).toEqual([["defer"], ["reply", "start"], ["edit", "now"]]);
    });
});
