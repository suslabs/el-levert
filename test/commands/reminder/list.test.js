import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import { cleanupRuntime, createCommandRuntime, getCommand } from "../../helpers/commandHarness.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";
import { createReminderContext, getButton } from "../../helpers/reminderHarness.js";

let runtime, ctx, manager;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ctx = createReminderContext(runtime);
    manager = runtime.client.reminderManager;
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

async function populate(count) {
    const now = Date.now();

    for (let i = 1; i <= count; i++) {
        const start = now + i * Util.durationMillis.hour;
        await manager.add(ctx.user, { now, start }, "Task " + i);
    }
}

describe("reminder list", () => {
    test("publishes exactly once and keeps the original identities after reordering", async () => {
        expect((await ctx.send("list")).content).toBe(":information_source: You have **no** reminders.");
        await populate(4);
        expect(() => ctx.command.getTargets(ctx.user, [1])).toThrow("doesn't exist");

        const page = await ctx.send("list --page 2 --limit 2");
        expect(ctx.reply).toHaveBeenCalledTimes(1);
        expect(page.content).toContain("five minutes");
        expect(page.embeds[0].description).toMatch(/3\. .*Task 3.*:f>.*:R>/);
        await ctx.send("remove 1");
        await ctx.send('add 5m "new"');
        expect((await ctx.send("edit 1 in 2 hours")).content).toContain("doesn't exist");
        expect((await ctx.send("edit 2 in 6 hours")).content).toContain("Task 2");
        expect(ctx.command.getTargets(ctx.user, [4])).toEqual([{ idx: 3, id: 4 }]);
        expect(ctx.command.getTargets("another", [2])).toEqual([{ idx: 1 }]);
    });

    test("keeps all controls author-only and clamps pages", async () => {
        await populate(4);
        const page = await ctx.send("list --page 99 --limit 2");
        const handler = runtime.client.interactionHandler;
        const user = createDiscordUser({ id: "visitor" });

        expect(page.embeds[0].description).toContain("Task 4");

        for (const action of ["next", "prev", "first", "last", "jump"]) {
            const interaction = ctx.click(page, getButton(page, action), { user });
            await handler.execute(interaction);
            expect(interaction.calls[0][1].content).toContain("Only the owner");
        }

        const jump = ctx.click(page, getButton(page, "jump"));
        await handler.execute(jump);
        const modal = jump.calls[0][1].data.custom_id;
        const fields = { getTextInputValue: () => "1" };
        const foreign = ctx.click(page, modal, { user, fields });
        await handler.execute(foreign);
        expect(foreign.calls[0][1].content).toContain("Only the owner");
        const submit = ctx.click(page, modal, { fields });
        await handler.execute(submit);
        expect((await submit.fetchReply()).embeds[0].description).toContain("Task 1");
    });

    test("exports the exact overflowing page or the full account on request", async () => {
        await populate(6);
        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 20 });
        const fetch = vi.spyOn(manager.remind_db, "fetch");

        const page = await ctx.send("list -p 2 -l 2");
        const dump = page.files[0].attachment.toString();
        expect(dump).toContain("3. Task 3");
        expect(dump).toContain("4. Task 4");
        expect(dump).not.toMatch(/Task [1256]/);
        expect(fetch).toHaveBeenCalledTimes(1);

        for (const text of ["all", "list --all"]) {
            const full = await ctx.send(text);
            expect(full.files[0].name).toBe("reminders.txt");
            expect(full.files[0].attachment.toString()).toContain("6. Task 6");
        }
    });

    test("voids failed publication, expires independently and retires a delayed publication on reload", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const now = Date.now();
        vi.setSystemTime(now);
        await populate(2);
        const { send, user, command, reply } = ctx;

        await send("list");
        await send("remove 1");
        vi.setSystemTime(now + 100);
        await send("list deleted");
        vi.setSystemTime(now + 5 * Util.durationMillis.minute - 1);
        expect(command.getTargets(user, [2])).toEqual([{ idx: 1, id: 2 }]);
        vi.setSystemTime(Date.now() + 1);
        expect(command.getTargets(user, [2])).toEqual([{ idx: 1 }]);
        expect(command.getTargets(user, [1], true)[0].id).toBeGreaterThan(0);

        await send("list");
        reply.mockRejectedValueOnce(new TypeError("transport"));
        await expect(send("list")).rejects.toThrow("transport");
        expect(command.getTargets(user, [1])).toEqual([{ idx: 0 }]);
        expect(command.getTargets(user, [1], true)[0].id).toBeGreaterThan(0);

        const tracker = command._lastLists;
        reply.mockImplementationOnce(async () => {
            await runtime.client.commandManager.reloadCommands();
            return { id: "late" };
        });
        await send("list");
        expect(tracker.size).toBe(0);
        expect(command).not.toHaveProperty("_lastLists");
        expect(getCommand(runtime, "r").getTargets(user, [1])).toEqual([{ idx: 0 }]);
    });
});
