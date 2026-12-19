import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import ReminderError from "../../../src/errors/ReminderError.js";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    executeCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
    msg = createCommandMessage("%reminder add");
});

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

describe("reminder add command", () => {
    test("validates input and creates reminders through the real database", async () => {
        const command = getCommand(runtime, "reminder");

        await expect(renderCommandContent(runtime, command, "add", { msg })).resolves.toContain('<date> ["message"]');
        await expect(renderCommandContent(runtime, command, 'add nonsense "Pay rent"', { msg })).resolves.toContain(
            "Invalid date"
        );
        await expect(renderCommandContent(runtime, command, 'add in 1 hour ""', { msg })).resolves.toContain(
            "Invalid reminder message"
        );
        await expect(renderCommandContent(runtime, command, 'add in 1 hour "Pay rent"', { msg })).resolves.toContain(
            "You will be reminded"
        );
        await expect(renderCommandContent(runtime, command, "add in 2 hours", { msg })).resolves.toContain(
            "You will be reminded"
        );
        await expect(
            renderCommandContent(runtime, command, 'add every 1d "Standup meeting"', { msg })
        ).resolves.toContain("(every day)");
        await expect(
            renderCommandContent(runtime, command, 'add every 10d 12:46 "Check backups"', { msg })
        ).resolves.toContain("(every 1 week, 3 days)");
        await expect(
            renderCommandContent(runtime, command, 'add 12:46 every 1d "Standup"', { msg })
        ).resolves.toContain("(every day)");
        await expect(
            renderCommandContent(runtime, command, 'add 12:46 "Take meds" --every 1d', { msg })
        ).resolves.toContain("(every day)");
        await expect(
            renderCommandContent(runtime, command, 'add 12:46 "Test" --every invalid', { msg })
        ).resolves.toContain("Invalid recurring interval");
        await expect(renderCommandContent(runtime, command, 'add every 30s "Standup"', { msg })).resolves.toContain(
            "Repeat interval must be at least 1 minute"
        );
        await expect(
            renderCommandContent(runtime, command, 'add 12:46 "Test" --every 10s', { msg })
        ).resolves.toContain("Repeat interval must be at least 1 minute");
    });

    test("extracts and trims reply message content when message argument is omitted", async () => {
        const command = getCommand(runtime, "reminder");

        const replyMsg = {
            id: "msg-12345",
            channelId: "ch-67890",
            guildId: "guild-111",
            content: "Check this important task tomorrow",
            url: "https://discord.com/channels/guild-111/ch-67890/msg-12345"
        };

        const res = await renderCommandContent(runtime, command, "add 1 hour", { msg, replyMsg });
        expect(res).toContain("You will be reminded from replied message on");
        expect(res).toContain("Check this important task tomorrow");
        expect(res).toContain("https://discord.com/channels/guild-111/ch-67890/msg-12345");
    });

    test("stores a monthly schedule with its cutoff", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(2026, 0, 15, 11));
        const command = getCommand(runtime, "reminder");
        const result = await renderCommandContent(runtime, command, 'add every 1 month for 1 month "Monthly"', { msg });
        const { items } = await runtime.client.reminderManager.list({ user: msg.author.id }, { all: true });
        const reminder = items.find(item => item.msg === "Monthly");

        expect(result).not.toContain("shortly");
        expect(result).toContain(reminder.getTimestamp(reminder.nextAt).render(true));
        expect(result).toContain("every month until");
        expect(reminder.interval).toBe("1M");
        expect(reminder.nextAt).toBe(reminder.getOccurrence(1));
        expect(reminder.end).toBe(new Date(2026, 2, 15, 11).getTime());
    });

    test("uses one strict final message and keeps options inside quotes literal", async () => {
        const command = getCommand(runtime, "r");
        const manager = runtime.client.reminderManager;

        for (const text of [
            '1h "x" junk',
            '1h "x""y"',
            '1h "unfinished',
            '1h "x" "y"',
            "1h bad",
            '1h --every ""',
            "1h --every=",
            '1h --every "  "',
            "1h -e 2h --interval 2h",
            '1h "two\nlines"',
            "1h --unknown"
        ]) {
            await executeCommand(command, "add " + text, { msg });
            expect(await manager.exists(msg.author.id)).toBe(false);
        }

        for (const quote of ["'", '"', "`"]) {
            const text = `${quote}--every 2d ${quote}`;
            await executeCommand(command, `create --every 2h 1h ${text}`, { msg });
        }

        const rows = await manager.remind_db.fetch(msg.author.id);
        expect(rows).toHaveLength(3);
        expect(rows.every(row => row.msg === "--every 2d" && row.interval === 2 * Util.durationMillis.hour)).toBe(true);
    });

    test("keeps a complete DM link and only whole graphemes from the first line", async () => {
        const command = getCommand(runtime, "r");
        const manager = runtime.client.reminderManager;
        const replyMsg = { channelId: "2", id: "3", content: "a🙂b\nignored" };
        const url = "https://www.discord.com/channels/@me/2/3";

        manager.maxMsgLength = url.length + 3;
        await executeCommand(command, 'add 1h ""', { msg, replyMsg });
        expect(await manager.exists(msg.author.id)).toBe(false);
        await executeCommand(command, "set 1h", { msg, replyMsg });
        manager.maxMsgLength = url.length;
        await executeCommand(command, "add 2h", { msg, replyMsg });
        manager.maxMsgLength--;
        expect(await renderCommandContent(runtime, command, "add 3h", { msg, replyMsg })).toContain("characters long.");
        expect((await manager.remind_db.fetch(msg.author.id)).map(row => row.msg)).toEqual([`a ${url}`, url]);
    });

    test("confirms today's first slot and never fires an extra occurrence on creation", async () => {
        const now = new Date(2026, 10, 23, 15).getTime();
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(now);
        const manager = runtime.client.reminderManager;
        const command = getCommand(runtime, "r");
        const result = await renderCommandContent(runtime, command, 'add at 4pm every day "Task"', { msg });
        expect(result).toContain(`<t:${(now + Util.durationMillis.hour) / Util.durationMillis.second}:f>`);
        expect(await manager.getPastReminders(now)).toEqual([]);
        expect(await manager.getPastReminders(now + Util.durationMillis.hour)).toHaveLength(1);
    });

    test("preserves escaped quotes and distinguishes reminder errors from transport failures", async () => {
        const command = getCommand(runtime, "reminder");
        const manager = runtime.client.reminderManager;

        await executeCommand(command, 'add 1 hour "say \\"hi\\""', { msg });
        const [saved] = await manager.remind_db.fetch(msg.author.id);
        expect(saved.msg).toBe('say "hi"');

        expect(await renderCommandContent(runtime, command, "add yesterday", { msg })).toContain("time in the past");

        const add = vi.spyOn(manager, "add");
        add.mockRejectedValueOnce(new ReminderError("Custom reminder failure"));
        expect(await renderCommandContent(runtime, command, "add tomorrow", { msg })).toContain(
            "Custom reminder failure"
        );

        add.mockRejectedValueOnce(new TypeError("unexpected"));
        await expect(executeCommand(command, "add tomorrow", { msg })).rejects.toThrow("unexpected");
    });
});
