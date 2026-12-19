import { afterEach, beforeEach, describe, expect, test } from "vitest";

import Util from "../../../src/util/Util.js";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
    msg = createCommandMessage("%reminder edit");
    const now = Date.now();
    await runtime.client.reminderManager.add(
        msg.author.id,
        {
            now,
            start: now + Util.durationMillis.minute,
            interval: Util.durationMillis.day
        },
        "Original task"
    );
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder edit command", () => {
    test("edits reminder date only", async () => {
        const command = getCommand(runtime, "reminder");
        const out = await renderCommandContent(runtime, command, "edit 1 in 2 hours", { msg });

        expect(out).toContain("Updated reminder **1**");
        expect(out).toContain("Original task");

        const { items: reminders } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true });
        expect(reminders[0].msg).toBe("Original task");
        expect(reminders[0].start).toBeGreaterThan(Date.now() + 3_600_000);
        expect(reminders[0].interval).toBe(86_400_000);
    });

    test("updates recurring interval and clears recurrence", async () => {
        const command = getCommand(runtime, "reminder");

        const outEvery = await renderCommandContent(runtime, command, "edit 1 --every 2d", { msg });
        expect(outEvery).toContain("Updated reminder **1**");
        expect(outEvery).toContain("(every 2 days)");

        let { items: reminders } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true });
        expect(reminders[0].interval).toBe("2D");

        const outClear = await renderCommandContent(runtime, command, "edit 1 --clear-every", { msg });
        expect(outClear).toContain("Updated reminder **1**");
        expect(outClear).not.toContain("every");

        ({ items: reminders } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true }));
        expect(reminders[0].interval).toBeNull();
    });

    test("edits both date and recurring interval simultaneously", async () => {
        const command = getCommand(runtime, "reminder");
        const out = await renderCommandContent(runtime, command, "edit 1 in 3 hours --every 5h", { msg });

        expect(out).toContain("Updated reminder **1**");
        expect(out).toContain("(every 5 hours)");

        const { items: reminders } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true });

        expect(reminders[0].msg).toBe("Original task");
        expect(reminders[0].start).toBeGreaterThan(Date.now() + 7_200_000);
        expect(reminders[0].interval).toBe(18_000_000);
    });

    test("keeps the cutoff when changing the schedule and removes it only when requested", async () => {
        const command = getCommand(runtime, "reminder");
        const { items } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true });
        const reminder = Util.first(items);
        reminder.end = reminder.start + 10 * Util.durationMillis.day;
        await runtime.client.reminderManager.remind_db.update(reminder);

        expect(await renderCommandContent(runtime, command, "edit 1 in 2 hours --every 1d", { msg })).toContain(
            "Updated reminder"
        );
        let saved = await runtime.client.reminderManager.remind_db.fetchById(reminder.id);
        expect(saved.end).toBe(reminder.end);

        expect(await renderCommandContent(runtime, command, "edit 1 --clear-end", { msg })).toContain(
            "Updated reminder"
        );
        saved = await runtime.client.reminderManager.remind_db.fetchById(reminder.id);
        expect(saved.end).toBeNull();
    });

    test("preserves a due but unsent occurrence when clearing recurrence", async () => {
        const command = getCommand(runtime, "reminder");
        const { items } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true });
        const reminder = Util.first(items);
        const day = Util.durationMillis.day;

        const due = Date.now() - Util.durationMillis.minute;
        reminder.start = due - day;
        reminder.nextAt = due;
        await runtime.client.reminderManager.remind_db.update(reminder);

        expect(await renderCommandContent(runtime, command, "edit 1 --clear-every", { msg })).toContain(
            "Updated reminder"
        );

        const saved = await runtime.client.reminderManager.remind_db.fetchById(reminder.id);
        expect(saved.start).toBe(due);
        expect(saved.nextAt).toBe(due);
        expect(saved.interval).toBeNull();
    });

    test("accepts independent cutoffs and rejects conflicts without changing the schedule or message", async () => {
        const command = getCommand(runtime, "r");
        const db = runtime.client.reminderManager.remind_db;
        await execute("1 for 2 days");
        const [before] = await db.fetch(msg.author.id);
        const end = new Date(before.nextAt);
        end.setDate(end.getDate() + 2);
        expect(before.end).toBe(end.getTime());

        for (const text of [
            "--every 2h --clear-interval",
            "--once daily",
            "for 1d --clear-end",
            "until 2029 --once",
            "daily --every 2h",
            "--for 3d --until 2029",
            'tomorrow "new"',
            "tomorrow --every=",
            '--for ""',
            "for 1d --for 1d",
            "--until yesterday"
        ]) {
            await execute("1 " + text);
            expect((await db.fetchById(before.id)).getData()).toEqual(before.getData());
        }

        await execute('1 --until "tomorrow at 18:00"');
        expect((await db.fetchById(before.id)).end).not.toBe(before.end);
        await execute("1 tomorrow until 2029");
        expect((await db.fetchById(before.id)).end).toBe(new Date(2029, 11, 31, 23, 59, 59, 999).getTime());

        function execute(text) {
            return renderCommandContent(runtime, command, "edit " + text, { msg });
        }
    });

    test("works with aliases change and modify", async () => {
        const command = getCommand(runtime, "reminder");

        const out1 = await renderCommandContent(runtime, command, "change 1 in 4 hours", { msg });
        expect(out1).toContain("Updated reminder **1**");

        const out2 = await renderCommandContent(runtime, command, "modify 1 --every 12h", { msg });
        expect(out2).toContain("Updated reminder **1**");
        expect(out2).toContain("(every 12 hours)");
    });

    test("handles validation errors and edge cases", async () => {
        const command = getCommand(runtime, "reminder");

        await expect(renderCommandContent(runtime, command, "edit", { msg })).resolves.toContain("<index>");
        await expect(renderCommandContent(runtime, command, "edit abc", { msg })).resolves.toContain("<index>");
        await expect(renderCommandContent(runtime, command, "edit 0", { msg })).resolves.toContain("<index>");
        await expect(renderCommandContent(runtime, command, "edit 99 in 1 hour", { msg })).resolves.toContain(
            "doesn't exist"
        );
        await expect(renderCommandContent(runtime, command, "edit 1", { msg })).resolves.toContain("<index>");
        await expect(renderCommandContent(runtime, command, "edit 1 invalid_date", { msg })).resolves.toContain(
            "Invalid date"
        );
        await expect(
            renderCommandContent(runtime, command, "edit 1 in 1 hour --every 10s", { msg })
        ).resolves.toContain("Repeat interval must be at least 1 minute");
        await expect(
            renderCommandContent(runtime, command, "edit 1 in 1 hour --every invalid", { msg })
        ).resolves.toContain("Invalid recurring interval");
        await expect(renderCommandContent(runtime, command, "edit 1 yesterday --once", { msg })).resolves.toContain(
            "Can't set a reminder for a time in the past"
        );
    });
});
