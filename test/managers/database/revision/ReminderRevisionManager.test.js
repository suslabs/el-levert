import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../../src/util/Util.js";

import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";

let runtime, manager, db;
const now = new Date(2026, 0, 31, 16).getTime();
const { hour, day } = Util.durationMillis;

beforeEach(async () => {
    runtime = await createRuntime({ loadVMs: false });
    manager = runtime.client.reminderManager;
    db = manager.remind_db;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
}, 30000);

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
});

describe("ReminderRevisionManager", () => {
    test("retains every event and limits personal recovery before filtering by marker or subject", async () => {
        const ids = [];
        for (let i = 1; i <= 12; i++) {
            const row = await manager.add("a", { now, start: now + i * hour }, "row " + i);
            ids.push(row.id);
        }

        await manager.add("b", { now, start: now + day });
        await manager.removeAll("a", ids);
        await manager.remove("b", [{ idx: 0 }]);

        const audit = await manager.audit(
            { owner: "a", operation: "delete", actor: "a", from: now, to: now },
            { all: true }
        );
        expect(audit.totalCount).toBe(12);
        expect(audit.items.map(row => row.key.id)).toEqual(ids);
        const entries = await manager.listDeleted("a");
        expect(entries.map(entry => entry.reminder.id)).toEqual(ids.slice(0, 10));
        const first = { id: entries[0].id, idx: 0 };
        const outside = { id: audit.items[10].id, idx: 10 };
        await expect(manager.restore("a", [first, outside], { now })).rejects.toThrow("unavailable");
        await expect(manager.restore("b", [first], { now })).rejects.toThrow("unavailable");
        expect(await manager.exists("a")).toBe(false);

        const [restored] = await manager.restore("a", [first], { now });
        expect(restored.id).toBeGreaterThan(12);
        expect(await manager.listDeleted("a")).toHaveLength(9);

        for (const [limit, count] of [
            [1, 0],
            [100, 11],
            [10, 9]
        ]) {
            runtime.client.config.reminders.restoreLimit = limit;
            expect(await manager.listDeleted("a")).toHaveLength(count);
            expect(await manager.listDeleted("b")).toHaveLength(1);
        }

        runtime.client.config.reminders.restoreLimit = 0;
        await expect(manager.listDeleted("a")).rejects.toThrow("disabled");
        await manager.remove("a", [{ idx: 0 }]);
        const subject = await manager.audit({ owner: "a", reminder: ids[0] }, { all: true });
        expect(subject.items.map(item => item.operation)).toEqual(["delete", "revert", "delete", "create"]);
        const [, revert, deletion, creation] = subject.items;
        expect(revert).toMatchObject({ revertOf: deletion.id, restores: creation.id, key: { id: restored.id } });
        expect((await manager.auditDetail(deletion.id)).before.msg).toBe("row 1");
        expect((await manager.auditDetail(revert.id)).before).toBeNull();
        expect((await manager.auditDetail(revert.id)).after.id).toBe(restored.id);
        expect((await manager.audit({ owner: "a", operation: "delete" })).totalCount).toBe(13);
        runtime.client.config.reminders.restoreLimit = 100;
        await expect(manager.restore("a", [first], { now })).rejects.toThrow("unavailable");
    });

    test("audits an observed correction after disabled writes and imports an untracked baseline", async () => {
        const row = await manager.add("a", { now, start: now, interval: hour });
        runtime.client.config.features.auditLog = false;
        await manager.completeOccurrence(row, 0, { messageId: "1" });
        await manager.edit("a", { idx: 0 }, { now, end: now + day });
        await manager.add("b", { now, start: now + day }, "legacy");
        await expect(manager.listDeleted("a")).rejects.toThrow("disabled");

        runtime.client.config.features.auditLog = true;
        await manager.remove("a", [{ idx: 0 }]);
        await manager.remove("b", [{ idx: 0 }]);
        const audit = await manager.audit({ owner: "a" });
        expect(audit.items.map(item => item.reason)).toEqual(["remove", "resync", "add"]);
        expect(audit.items[1].actor).toBe(runtime.client.botId);
        expect((await manager.listDeleted("a"))[0].reminder).toMatchObject({
            nextAt: now + hour,
            end: now + day,
            msg: null
        });
        const legacyAudit = (await manager.audit({ owner: "b" })).items;
        expect(legacyAudit.map(item => item.operation)).toEqual(["delete", "import"]);
        expect(legacyAudit[0].actor).toBe("b");
        expect(legacyAudit[1].actor).toBe("none");
        expect(legacyAudit[1].reason).toBe("resync");
    });

    test("skips malformed predecessors, rolls back a failed second revert and excludes competing restores", async () => {
        for (const msg of ["one", "two", "three"]) {
            await manager.add("a", { now, start: now + day }, msg);
        }
        await manager.remove("a", [{ idx: 2 }, { idx: 0 }, { idx: 1 }]);
        const entries = await manager.listDeleted("a");
        expect(entries.map(entry => entry.reminder.msg)).toEqual(["three", "one", "two"]);
        await db.db.run("UPDATE Revisions SET snapshot = '{}' WHERE id = 2");
        expect(await manager.listDeleted("a")).toHaveLength(2);

        const targets = entries.slice(0, 2).map(({ id }, idx) => ({ id, idx }));
        runtime.client.config.reminders.msgLimit = 1;
        manager.maxMsgLength = 1;
        await expect(manager.restore("a", targets, { now })).rejects.toThrow("characters");
        manager.maxMsgLength = 512;

        await db.db.exec(`
            CREATE TRIGGER reject_revert BEFORE INSERT ON Revisions
            WHEN NEW.operation = 'revert' AND NEW.subjectId = 1
            BEGIN
                SELECT RAISE(ABORT, 'revert failed');
            END;
        `);
        await expect(manager.restore("a", targets, { now })).rejects.toThrow();
        expect(await manager.exists("a")).toBe(false);
        expect((await manager.audit({ operation: "revert" })).totalCount).toBe(0);
        await db.db.exec("DROP TRIGGER reject_revert");

        const results = await Promise.allSettled([
            manager.restore("a", targets, { now }),
            manager.restore("a", targets, { now })
        ]);
        expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect((await manager.audit({ operation: "revert" })).totalCount).toBe(2);
    });

    test("restores the original calendar anchor, skips deleted time and never replays progress", async () => {
        const row = await manager.add("a", { now, interval: "1M" });
        await manager.remove("a", [{ idx: 0 }]);
        const [entry] = await manager.listDeleted("a");
        const [restored] = await manager.restore("a", [{ idx: 0, id: entry.id }], { now: row.nextAt + 1 });
        expect(restored.start).toBe(now);
        expect(restored.nextAt).toBe(new Date(2026, 2, 31, 16).getTime());
        expect(restored.createdAt).toBe(now);
    });

    test("restores the normalized message validated against current limits", async () => {
        const row = await manager.add("a", { now, start: now + hour }, "legacy");
        await db.db.run("UPDATE Reminders SET msg = $msg WHERE id = $id", {
            $msg: "  legacy  ",
            $id: row.id
        });
        await manager.remove("a", [{ idx: 0 }]);

        const entry = Util.first(await manager.listDeleted("a"));
        expect(entry.reminder.msg).toBe("  legacy  ");

        const restored = Util.first(await manager.restore("a", [{ idx: 0, id: entry.id }], { now }));
        expect(restored.msg).toBe("legacy");
        expect((await db.fetchById(restored.id)).msg).toBe("legacy");
    });
});
