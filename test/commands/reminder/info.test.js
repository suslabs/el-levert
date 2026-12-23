import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import Util from "../../../src/util/Util.js";

import {
    cleanupRuntime,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton
} from "../../helpers/commandHarness.js";

let runtime, ctx, manager, handler;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ctx = createInteractionCommandContext(runtime, "r");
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

    test("guards restore-at backslashes, null picker revisions, and missing restore command", async () => {
        const now = Date.now();
        await manager.add(ctx.user, { now, start: now + Util.durationMillis.hour }, "past one-time");

        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(now);
        const removed = await ctx.send("remove 1");
        vi.setSystemTime(now + 2 * Util.durationMillis.hour);

        const list = await ctx.send("list deleted");
        const select = ctx.click(list, getButton(list, "select"));
        await handler.execute(select);
        const detail = await select.fetchReply();

        const restoreAt = ctx.click(detail, getButton(detail, "restore-at"));
        await handler.execute(restoreAt);
        const modal = restoreAt.calls[0][1].data.custom_id;
        const backslash = ctx.click(detail, modal, { fields: { getTextInputValue: () => "tomorrow \\" } });
        await handler.execute(backslash);
        expect(backslash.calls[0][1].content).toContain("Invalid replacement time");

        const active = await ctx.send("add 1h");
        expect(active.content).toBeDefined();
        const activeList = await ctx.send("list");
        const forgedId = ComponentSession.createCustomId(
            "pick",
            "number",
            [...handler.sessionsFor(ctx.user)].find(session => session.message?.id === activeList.id).id,
            { revision: "null" }
        );
        const forged = ctx.click(activeList, forgedId);
        await handler.execute(forged);
        expect(forged.calls).toEqual([["deferUpdate"]]);

        const { default: ReminderUndoPrompt } = await import("../../../src/structures/views/ReminderUndoPrompt.js");
        const reminderCmd = runtime.client.commandManager.searchCommands("reminder");
        vi.spyOn(reminderCmd, "getSubcmd").mockReturnValueOnce(null);
        const fallback = { content: "removed" };
        await expect(ReminderUndoPrompt.offer({ author: { id: ctx.user } }, fallback, [1])).resolves.toBe(fallback);
        expect(removed.content).toContain("Removed 1");
    });
});
