import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

const { minute, hour, day } = Util.durationMillis;
const now = new Date(2026, 0, 15, 14).getTime();

let runtime, manager;

beforeEach(async () => {
    runtime = await createRuntime({ loadVMs: false, loadHandlers: true });
    manager = runtime.client.reminderManager;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

describe("ReminderManager", () => {
    test("uses one account read for count and page with a deterministic tie break", async () => {
        expect(await manager.list("a")).toEqual({ items: [], totalCount: 0 });
        const first = await manager.add("a", { start: now + hour, now }, "first");
        const second = await manager.add("a", { start: now + hour, now });
        await manager.add("b", { start: now, now });
        expect(await manager.exists(["a", "b", "c"])).toEqual([true, true, false]);

        const fetch = vi.spyOn(manager.remind_db, "fetch");
        const page = await manager.list({ user: "a", now }, { page: 2, limit: 1 });
        expect(fetch).toHaveBeenCalledOnce();
        expect(page.totalCount).toBe(2);
        expect(page.items[0].id).toBe(second.id);
        expect(await manager.list("a", { offset: 2 })).toEqual({ items: [], totalCount: 2 });

        await expect(manager.removeAll("a", [first.id])).rejects.toThrow("changed");
        const removed = await manager.removeAll("a", [second.id, first.id]);
        expect(removed.count).toBe(2);
        expect(removed.deletionIds).toHaveLength(2);
        expect(await manager.exists("b")).toBe(true);
        expect(await manager.remove("a", [{ idx: 0 }])).toEqual({ items: [], deletionIds: [] });
    });

    test("guards a full batch against foreign or stale IDs", async () => {
        const a = await manager.add("a", { start: now, now });
        const b = await manager.add("b", { start: now, now });
        const targets = [
            { idx: 0, id: a.id },
            { idx: 1, id: b.id }
        ];
        await expect(manager.remove("a", targets)).rejects.toMatchObject({ ref: 2 });
        await expect(manager.edit("b", targets[0], { now, start: now + minute })).rejects.toThrow("doesn't exist");
        expect(await manager.exists(["a", "b"])).toEqual([true, true]);
        expect(await manager.listDeleted("a")).toEqual([]);
    });

    test("serializes concurrent edits and one-time snoozes against current storage", async () => {
        const start = now + hour,
            end = start + day;
        const row = await manager.add("a", { now, start, interval: minute, end });
        const target = { idx: 0, id: row.id };
        await Promise.all([
            manager.edit("a", target, { now, start: start + minute }),
            manager.edit("a", target, { now, interval: 2 * minute })
        ]);
        expect(await manager.remind_db.fetchById(row.id)).toMatchObject({
            start: start + minute,
            interval: 2 * minute,
            end
        });

        await manager.edit("a", target, { now, interval: null });
        const results = await Promise.all([manager.snooze("a", target, minute), manager.snooze("a", target, minute)]);
        expect(results.map(result => result.reminder.start).sort()).toEqual([start + 2 * minute, start + 3 * minute]);
        expect((await manager.remind_db.fetchById(row.id)).nextAt).toBe(start + 3 * minute);
        await expect(manager.snooze("b", target, minute)).rejects.toThrow("doesn't exist");
        await expect(manager.snooze("b", null, minute)).rejects.toThrow("No reminders");
        await expect(manager.snooze("a", target, -minute)).rejects.toThrow("Invalid snooze duration");
    });

    test("delays only the selected occurrence and rolls back an advance on failed insertion", async () => {
        const start = now + 2 * hour;
        const row = await manager.add("a", { now, start, interval: "1D", end: start + day }, "daily");
        const target = { idx: 0, id: row.id };
        const db = manager.remind_db;
        await db.db.exec(`
            CREATE TRIGGER reject_copy BEFORE INSERT ON Reminders
            BEGIN
                SELECT RAISE(ABORT, 'no copy');
            END;
        `);
        await expect(manager.snooze("a", target, minute)).rejects.toThrow();
        expect((await db.fetchById(row.id)).nextAt).toBe(start);
        await db.db.exec("DROP TRIGGER reject_copy");

        const result = await manager.snooze("a", target, 10 * minute);
        expect(result.nextRegularAt).toBe(start + day);
        expect(result.recurring).toBe(true);
        expect(result.reminder).toMatchObject({ start: start + 10 * minute, interval: null, msg: "daily" });
        expect(await db.fetchById(row.id)).toMatchObject({ start, nextAt: start + day });
        expect(await manager.getPastReminders(start)).toEqual([]);
        await manager.snooze("a", target, minute);
        expect(await db.fetchById(row.id)).toBeNull();
        expect(await manager.listDeleted("a")).toEqual([]);
        const log = await manager.audit({}, { all: true });
        expect(log.items.map(item => item.reason)).toEqual(["snooze", "snooze", "snooze", "snooze", "add"]);
    });

    test("uses the last delivery only on omission, consumes it once and keeps newer deliveries", async () => {
        const first = await manager.add("a", { now, start: now }, "earlier");
        const last = await manager.add("a", { now, start: now }, "later");
        const id = "120000000000000002";
        await manager.completeOccurrence(last, 0, { messageId: id });
        await manager.completeOccurrence(first, 0, { messageId: "120000000000000001" });
        await expect(manager.snooze("a", { idx: 1 }, minute)).rejects.toThrow("doesn't exist");
        expect(await manager.exists("a")).toBe(false);

        const appointment = await manager.add("a", { now, start: now + day }, "appointment");
        const prompt = { reminder: first, at: now, messageId: "120000000000000001" };
        await manager.snooze("a", prompt, 5 * minute);
        expect((await manager.snooze("a", null, minute)).reminder.msg).toBe("later");
        expect((await manager.snooze("a", null, minute)).reminder.nextAt).toBe(now + 2 * minute);
        expect((await manager.remind_db.fetchById(appointment.id)).start).toBe(now + day);
        await expect(manager.snooze("b", prompt, minute)).rejects.toThrow("doesn't exist");
    });

    test("enforces configured and Discord message limits at the write boundary", async () => {
        const intent = { now, start: now };
        runtime.client.config.reminders.msgLimit = 3;
        const small = new manager.constructor(true);
        expect(small.maxMsgLength).toBe(3);
        await expect(small.add("a", intent, "abcd")).rejects.toThrow("at most 3 characters");
        runtime.client.config.reminders.msgLimit = 10000;
        const capped = new manager.constructor(true);
        expect(capped.maxMsgLength).toBe(1500);
        await expect(capped.add("a", intent, "a".repeat(1501))).rejects.toThrow("at most 1500 characters");
        expect((await manager.add("a", intent, "a".repeat(512))).msg).toHaveLength(512);
        await expect(manager.add("a", intent, "a\nb")).rejects.toThrow("single line");
    });

    test("validates indices and normalizes messages using both check modes", async () => {
        expect(manager.checkIndex(0)).toBe(0);
        expect(manager.checkIndex(2, false)).toEqual([2, null]);

        for (const idx of [-1, 0.5, Number.MAX_SAFE_INTEGER]) {
            expect(manager.checkIndex(idx, false)).toEqual([null, "Invalid reminder index"]);
            expect(() => manager.checkIndex(idx)).toThrow("Invalid reminder index");
        }

        expect(manager.checkMessage(null)).toBeNull();
        expect(manager.checkMessage(123, false)).toEqual(["123", null]);
        expect(manager.checkMessage("  hello  ")).toBe("hello");
        expect(manager.checkMessage("   ", false)).toEqual([null, "Invalid reminder message"]);
        expect(() => manager.checkMessage("a\nb")).toThrow("single line");

        const row = await manager.add("a", { now, start: now }, 123);
        expect(row.msg).toBe("123");
    });
});
