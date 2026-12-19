import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import { cleanupRuntime, createCommandRuntime } from "../../helpers/commandHarness.js";
import { createReminderContext } from "../../helpers/reminderHarness.js";

let runtime, ctx, manager;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true, config: { cmdPrefix: "!" } });
    ctx = createReminderContext(runtime);
    manager = runtime.client.reminderManager;
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

describe("personal recovery", () => {
    test("requires a fresh deleted list and keeps both lists stable across a restart and restore", async () => {
        const { send, user } = ctx;
        await send('add 1h "A"');
        await send('add 2h "B"');
        await send("list");
        await send("delete 2 1");
        await manager.unload();
        await manager.load();

        expect((await send("restore 1")).content).toContain("!r list deleted");
        const page = await send("list deleted");
        expect(page.embeds[0].description).toMatch(/1\. .*B.*Deleted[\s\S]*2\. .*A/);
        expect(page.embeds[0].description).not.toContain(user);
        expect((await send("restore 2")).content).toContain("Restored 1");
        expect((await send("restore 1 2")).content).toContain("Nothing was restored");
        expect((await send("restore 1")).content).toContain("Restored 1");
        expect((await send("remove 1")).content).toContain("doesn't exist");

        const rows = await manager.remind_db.fetch(user);
        expect(rows.map(row => row.msg)).toEqual(["A", "B"]);
        expect(rows.every(row => row.id > 2)).toBe(true);
    });

    test("restricts replacement to elapsed one-time reminders and preserves an ended series", async () => {
        const { send, user } = ctx;
        const now = new Date(2026, 9, 5, 15).getTime();
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(now);
        await send('add 1h "past"');
        await send("add hourly for 1 hour");
        await send("remove 1 2");
        vi.setSystemTime(now + 3 * Util.durationMillis.hour);
        await send("list deleted");

        for (const text of [
            "1 1",
            "2 --at tomorrow",
            "1 2 --at tomorrow",
            '1 --at ""',
            "1 --at 2h --at 3h",
            "1 --at yesterday",
            "1 --at daily",
            "1 --owner 2",
            '1 --at "tomorrow garbage"'
        ]) {
            await send("restore " + text);
            expect(await manager.exists(user)).toBe(false);
        }

        expect((await send("restore 1")).content).toContain("--at");
        expect((await send("restore 2")).content).toContain("ended");
        await send("restore 1 --at 2h");
        const [row] = await manager.remind_db.fetch(user);
        expect(row.nextAt).toBe(Date.now() + 2 * Util.durationMillis.hour);
        expect(row.createdAt).toBe(now);
        expect(row.msg).toBe("past");
    });

    test("rejects disabled recovery and exports only the owner's projection", async () => {
        await ctx.send('add 1h "private"');
        await ctx.send("unset 1");
        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 5 });

        const dump = await ctx.send("all deleted");
        expect(dump.files[0].name).toBe("deleted_reminders.txt");
        expect(dump.files[0].attachment.toString()).toContain("private");
        expect(dump.files[0].attachment.toString()).not.toContain(ctx.user);
        runtime.client.config.reminderRestoreLimit = 0;
        expect((await ctx.send("restore 1")).content).toContain("disabled");
        expect((await ctx.send("list deleted")).content).toContain("disabled");
    });
});
