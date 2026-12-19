import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { cleanupRuntime, createCommandRuntime } from "../../helpers/commandHarness.js";
import { createReminderContext } from "../../helpers/reminderHarness.js";

let runtime, ctx;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ctx = createReminderContext(runtime);
    for (const i of [1, 2, 3, 4]) {
        await ctx.send(`add ${i}h "Task ${i}"`);
    }
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder remove", () => {
    test("rejects malformed or repeated numbers and reports the missing target before deleting", async () => {
        for (const text of ["", "nope", "0", "-1", "1 01", "1,2", "1 2 bad", "9007199254740992"]) {
            expect((await ctx.send("remove " + text)).content).toContain("<index> [index ...]");
        }

        expect((await ctx.send("remove 2 5 1")).content).toContain("doesn't exist");
        expect((await runtime.client.reminderManager.list({ user: ctx.user })).totalCount).toBe(4);
    });

    test("returns request order and leaves holes in remembered lists", async () => {
        await ctx.send("list");
        const removed = await ctx.send("delete 4 2");
        expect(removed.embeds[0].description).toMatch(/^\*\*4\*\*\..*Task 4.*\*\*2\*\*\..*Task 2/s);
        expect((await ctx.send("remove 3 2")).content).toContain("Nothing was removed");
        expect((await ctx.send("unset 3")).content).toContain("Removed 1 reminder");
        await ctx.send("remove 1");
        expect((await ctx.send("remove 1")).content).toContain("doesn't exist");
    });

    test("rolls back earlier writes and history if a later row fails", async () => {
        const manager = runtime.client.reminderManager;
        await manager.remind_db.db.exec(`
            CREATE TRIGGER reject_second BEFORE DELETE ON Reminders WHEN OLD.id = 2
            BEGIN
                SELECT RAISE(ABORT, 'delete failed');
            END;
        `);
        await expect(ctx.send("remove 1 2")).rejects.toThrow();
        expect((await manager.list({ user: ctx.user })).totalCount).toBe(4);
        expect(await manager.listDeleted(ctx.user)).toEqual([]);
    });
});
