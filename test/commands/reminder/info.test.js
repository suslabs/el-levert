import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import { cleanupRuntime, createCommandRuntime } from "../../helpers/commandHarness.js";
import { createReminderContext, getButton } from "../../helpers/reminderHarness.js";

let runtime, ctx, manager, handler;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ctx = createReminderContext(runtime);
    manager = runtime.client.reminderManager;
    handler = runtime.client.interactionHandler;
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

describe("reminder management", () => {
    test("inspects and reschedules an exact selected row and rejects a stale modal", async () => {
        await ctx.send('add 1h "first"');
        await ctx.send('add 2h "second"');
        const page = await ctx.send("list");
        const detail = await ctx.send("info 2");
        expect(detail.embeds[0].description).toContain("second");
        expect(detail.embeds[0].description).toContain("Created");

        const edit = ctx.click(detail, getButton(detail, "edit"));
        await handler.execute(edit);
        const modal = edit.calls[0][1].data.custom_id;

        await ctx.send("edit 2 3h");
        const submit = ctx.click(detail, modal, { fields: { getTextInputValue: () => "4h" } });
        await handler.execute(submit);
        expect((await submit.fetchReply()).content).toContain("changed");

        await ctx.send("list");
        await handler.execute(ctx.click(page, getButton(page, "select")));
        expect(await manager.exists(ctx.user)).toBe(true);
    });

    test("uses a number modal for large pages and restores exact deletions through Undo", async () => {
        const now = Date.now();

        for (let i = 1; i <= 21; i++) {
            await manager.add(ctx.user, { now, start: now + i * Util.durationMillis.hour }, "Task " + i);
        }

        const page = await ctx.send("list --limit 50");
        const open = ctx.click(page, getButton(page, "number"));
        await handler.execute(open);
        const modal = open.calls[0][1].data.custom_id,
            select = ctx.click(page, modal, { fields: { getTextInputValue: () => "21" } });

        await handler.execute(select);
        expect((await select.fetchReply()).embeds[0].description).toContain("Task 21");

        const removed = await ctx.send("remove 1 2");
        const undo = ctx.click(removed, getButton(removed, "undo"));
        await handler.execute(undo);
        expect((await undo.fetchReply()).content).toContain("Restored 2");
        expect((await manager.list({ user: ctx.user })).totalCount).toBe(21);
    });

    test("preserves progress on an unchanged edit and suppresses delivery promises when polling is disabled", async () => {
        manager.sendInterval = -1;
        const saved = await ctx.send("add 1h");
        expect(saved.content).toContain("Scheduled delivery is disabled");

        const result = await ctx.send("edit 1 --clear-every");
        expect(result.content).toContain("already one-time");

        const page = await ctx.send("list");
        expect(page.content).toContain("Scheduled delivery is disabled");
    });
});
