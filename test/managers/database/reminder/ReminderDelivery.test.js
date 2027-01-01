import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../../src/util/Util.js";

import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";
import { createDiscordUser, defaultReplyValue } from "../../../helpers/discordStubs.js";

const { minute, hour, day } = Util.durationMillis;
const now = new Date(2026, 8, 24, 15, 23).getTime();

let runtime, manager, delivery, send, lookup;

beforeEach(async () => {
    runtime = await createRuntime({
        loadVMs: false,
        loadHandlers: true,
        config: { reminders: { sendInterval: hour } }
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);

    send = vi.fn(data => defaultReplyValue(data, String(send.mock.calls.length)));
    lookup = vi.fn(id => createDiscordUser({ id, send }));
    runtime.client.fetchUser = lookup;
    manager = runtime.client.reminderManager;
    manager.startSendLoop();
    delivery = manager.delivery;
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

describe("ReminderDelivery", () => {
    test("polls hourly at 16:23 and 17:23 exactly, preserving progress across edits and restart", async () => {
        manager.startSendLoop();
        expect(manager.delivery).toBe(delivery);
        const row = await manager.add("a", { now, interval: hour, end: now + day }, "test");
        await delivery._sendReminders();
        vi.setSystemTime(now + hour - 1);
        await delivery._sendReminders();
        expect(send).not.toHaveBeenCalled();

        vi.setSystemTime(now + hour);
        await delivery._sendReminders();
        await delivery._sendReminders();
        expect(send).toHaveBeenCalledOnce();
        expect(send.mock.calls[0][0].content).toContain(row.getTimestamp(now + 2 * hour).render(true));
        await manager.edit("a", { idx: 0 }, { now: Date.now(), end: null });
        await manager.edit("a", { idx: 0 }, { now: Date.now(), start: now, interval: hour });

        await manager.unload();
        expect(delivery.loop.running).toBe(false);
        await manager.load();
        manager.startSendLoop();
        await manager.delivery._sendReminders();
        expect(send).toHaveBeenCalledOnce();
        vi.setSystemTime(now + 2 * hour);
        await manager.delivery._sendReminders();
        expect(send).toHaveBeenCalledTimes(2);
        expect(await manager.remind_db.fetchById(row.id)).toMatchObject({ start: now, nextAt: now + 3 * hour });
    });

    test("waits for the in-flight delivery before closing SQLite", async () => {
        await manager.add("a", { now, start: now });
        let finish;
        send.mockImplementationOnce(
            data =>
                new Promise(resolve => {
                    finish = () => resolve(defaultReplyValue(data, "1"));
                })
        );

        delivery.loop._run();
        await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
        const stopping = manager.unload();
        expect(delivery.loop.running).toBe(false);
        finish();
        await stopping;
        await manager.load();
        expect(await manager.exists("a")).toBe(false);
        expect((await manager.audit({ owner: "a" })).items[0].reason).toBe("delivered");
    });

    test("does not start disabled loops or sweeps", () => {
        const disabled = new manager.constructor(false);
        disabled.startSendLoop();
        expect(disabled.delivery.running).toBe(false);
        runtime.client.config.reminders.sendInterval = -1;
        const stopped = new manager.constructor(true);
        stopped.startSendLoop();
        expect(stopped.delivery.running).toBe(false);
    });

    test("rechecks the row after lookup and guards replacements once sends begin", async () => {
        for (const change of [
            () => manager.edit("a", { idx: 0 }, { now, start: now + hour }),
            () => manager.snooze("a", { idx: 0 }, minute),
            () => manager.remove("a", [{ idx: 0 }]),
            row => manager.removeAll("a", [row.id])
        ]) {
            const row = await manager.add("a", { now, start: now });
            lookup.mockImplementationOnce(async id => {
                await change(row);
                return createDiscordUser({ id, send });
            });
            await delivery.sendReminder(row, 0);
            await manager.remove("a", [{ idx: 0 }]);
        }
        expect(send).not.toHaveBeenCalled();

        const row = await manager.add("a", { now, start: now });
        send.mockImplementationOnce(async data => {
            await manager.edit("a", { idx: 0 }, { now, start: now + hour });
            return await defaultReplyValue(data, "1");
        });
        await delivery._sendReminders();
        expect((await manager.remind_db.fetchById(row.id)).start).toBe(now + hour);
        await delivery._sendReminders();
        expect(send).toHaveBeenCalledOnce();
    });

    test("respects a cutoff change during send and finishes a delayed last occurrence once", async () => {
        const row = await manager.add("a", { now, start: now, interval: minute });
        send.mockImplementationOnce(async data => {
            await manager.edit("a", { idx: 0 }, { now, end: now + 3 * minute });
            return await defaultReplyValue(data, "1");
        });
        await delivery._sendReminders();
        expect((await manager.remind_db.fetchById(row.id)).nextAt).toBe(now + minute);
        vi.setSystemTime(now + hour);
        await delivery._sendReminders();
        await delivery._sendReminders();
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[1][0].content).not.toContain("Next occurrence");
        expect(await manager.remind_db.fetchById(row.id)).toBeNull();
        expect(await manager.listDeleted("a")).toEqual([]);
    });

    test("retries persistence without resending after read, delete, advance or audit errors", async () => {
        for (const method of ["fetchById", "removeScheduled", "advance", "addRevision"]) {
            const interval = method === "advance" ? hour : null;
            const row = await manager.add("a", { now, start: now, interval });
            const failure = vi.spyOn(Object.getPrototypeOf(manager.remind_db), method);
            send.mockImplementationOnce(data => {
                failure.mockRejectedValueOnce(new TypeError("storage failure"));
                return defaultReplyValue(data, String(row.id));
            });

            await delivery._sendReminders();
            failure.mockRestore();
            expect((await manager.remind_db.fetchById(row.id)).nextAt).toBe(now);
            const calls = send.mock.calls.length;
            await delivery._sendReminders();
            expect(send).toHaveBeenCalledTimes(calls);
            const audit = await manager.audit({ owner: "a", reminder: row.id });
            expect(audit.items.map(item => item.reason)).toEqual(["delivered", "add"]);
        }
    });

    test("isolates failed lookups, absent recipients, null publications and transient sends", async () => {
        for (const user of ["a", "b", "c", "d", "e"]) {
            await manager.add(user, { now, start: now });
        }

        lookup.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(null);
        send.mockResolvedValueOnce(null).mockRejectedValueOnce(new TypeError("transient"));
        await delivery._sendReminders();
        expect(await manager.exists(["a", "b", "c", "d", "e"])).toEqual([true, false, true, true, false]);
        expect(delivery.refusals.size).toBe(0);
        const history = await manager.audit({ actor: runtime.client.botId });
        expect(history.items.map(item => item.reason).sort()).toEqual(["delivered", "recipient_unavailable"]);
        await delivery._sendReminders();
        expect(await manager.remind_db.list()).toEqual([]);
        await expect(manager.snooze("b", null, minute)).rejects.toThrow("No reminders");
    });

    test("backs off on both Discord refusals and resumes from the latest eligible occurrence", async () => {
        const row = await manager.add("a", { now, start: now, interval: minute });
        send.mockRejectedValueOnce({ code: 50007 }).mockRejectedValueOnce({ code: 50278 });
        await delivery._sendReminders();
        await delivery._sendReminders();
        expect(send).toHaveBeenCalledOnce();
        expect(delivery.refusals.isLimited("a")).toBe(true);
        expect(delivery.refusals.isLimited("b")).toBe(false);
        vi.setSystemTime(now + minute);
        await delivery._sendReminders();
        expect(send).toHaveBeenCalledTimes(2);
        vi.setSystemTime(now + 3 * minute);
        await delivery._sendReminders();
        expect(send).toHaveBeenCalledTimes(3);
        expect(delivery.refusals.size).toBe(0);
        expect((await manager.remind_db.fetchById(row.id)).nextAt).toBe(now + 4 * minute);
        await manager.snooze("a", null, minute);
        expect(runtime.client.interactionHandler.tracker.size).toBe(0);
    });
});
