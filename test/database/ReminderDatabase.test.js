import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import "../../setupGlobals.js";

import ReminderDatabase from "../../src/database/ReminderDatabase.js";
import OpenModes from "../../src/database/drivers/sqlite/OpenModes.js";
import Reminder from "../../src/structures/Reminder.js";

import Util from "../../src/util/Util.js";

const reminderQueryPath = path.resolve(projRoot, "src/database/query/reminder");
const reminderMigrationsPath = path.resolve(projRoot, "src/database/migrations/reminder");

let tempDir;
let openDatabases;

function createReminderDb(filename = "reminders.sqlite") {
    const dbPath = path.join(tempDir, filename);
    return new ReminderDatabase(dbPath, reminderQueryPath, {
        enableWAL: false,
        migrationsPath: reminderMigrationsPath
    });
}

async function track(db) {
    openDatabases.push(db);
    await db.create();
    await db.load();
    return db;
}

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-db-"));
    openDatabases = [];
});

afterEach(async () => {
    for (const db of openDatabases) {
        if (db.db !== null) {
            await db.close();
        }
    }

    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("ReminderDatabase", () => {
    test("stores reminders with generated ids and returns them sorted by start time", async () => {
        const db = await track(createReminderDb());

        await db.add(new Reminder({ user: "42", start: 3000, nextAt: 3000, msg: "late" }));
        await db.add(new Reminder({ user: "42", start: 1000, nextAt: 1000, msg: "early" }));
        await db.add(new Reminder({ user: "99", start: 2000, nextAt: 2000, msg: "other" }));

        expect(await db.exists("42")).toBe(true);
        expect(await db.exists("404")).toBe(false);
        expect(await db.exists(["42", "404", "99"])).toEqual([true, false, true]);
        expect(await db.exists([])).toEqual([]);

        const userReminders = await db.fetch("42");
        expect(userReminders.map(reminder => reminder.msg)).toEqual(["early", "late"]);
        expect(userReminders.map(reminder => reminder.id)).toEqual([2, 1]);

        const allReminders = await db.list();
        expect(allReminders.map(reminder => reminder.user)).toEqual(["42", "99", "42"]);

        await db.remove(userReminders[0]);
        expect((await db.fetch("42")).map(reminder => reminder.msg)).toEqual(["late"]);

        await db.removeAll("42");
        expect(await db.fetch("42")).toBeNull();
        expect(await db.exists("42")).toBe(false);
        expect((await db.list()).map(reminder => reminder.user)).toEqual(["99"]);
    });

    test("fetches by id, updates the static schedule, and interval", async () => {
        const db = await track(createReminderDb()),
            minuteMs = Util.durationMillis.minute,
            twoMinutesMs = 2 * Util.durationMillis.minute;

        await db.add(new Reminder({ user: "42", start: 1000, nextAt: 1000, msg: "repeat", interval: minuteMs }));
        const list = await db.fetch("42");
        expect(list).toHaveLength(1);

        const reminder = list[0];
        expect(reminder.interval).toBe(minuteMs);

        const fetched = await db.fetchById(reminder.id);
        expect(fetched).not.toBeNull();
        expect(fetched.msg).toBe("repeat");
        expect(fetched.interval).toBe(minuteMs);

        reminder.start = 2000;
        reminder.nextAt = 2000;
        reminder.end = 2000 + twoMinutesMs;
        reminder.interval = twoMinutesMs;
        await db.update(reminder);

        const updated = await db.fetchById(reminder.id);
        expect(updated.start).toBe(2000);
        expect(updated.nextAt).toBe(2000);
        expect((await db.advance(fetched, fetched.start + minuteMs)).changes).toBe(0);
        expect((await db.removeScheduled(fetched)).changes).toBe(0);
        expect((await db.remove(updated.clone({ user: "99" }))).changes).toBe(0);
        expect(updated.end).toBe(2000 + twoMinutesMs);
        expect(updated.msg).toBe("repeat");
        expect(updated.interval).toBe(twoMinutesMs);

        expect(await db.fetchById(99999)).toBeNull();
    });

    test("sorts by the next occurrence before applying pagination", async () => {
        const db = await track(createReminderDb());
        const now = Date.now();
        const minute = Util.durationMillis.minute;

        await db.add(
            new Reminder({ user: "42", start: now - minute, nextAt: now + minute, msg: "recurring", interval: minute })
        );
        const start = now + minute / 2;
        await db.add(new Reminder({ user: "42", start, nextAt: start, msg: "first" }));

        expect((await db.fetch("42", { limit: 1 })).map(item => item.msg)).toEqual(["first"]);
        expect((await db.fetch("42", { limit: 1, offset: 1 })).map(item => item.msg)).toEqual(["recurring"]);
    });

    test("persists a calendar interval", async () => {
        const db = await track(createReminderDb());
        const start = Date.now();
        const reminder = new Reminder({ user: "42", start, nextAt: start, msg: "monthly", interval: "1M" });

        await db.add(reminder);
        expect((await db.fetchById(reminder.id)).interval).toBe("1M");
    });

    test("migrates a totally unmigrated database lacking interval column and migrations table", async () => {
        const dbPath = path.join(tempDir, "legacy_reminders.sqlite");
        const rawDb = new ReminderDatabase(dbPath, reminderQueryPath, {
            enableWAL: false,
            migrationsPath: reminderMigrationsPath
        });
        openDatabases.push(rawDb);

        await rawDb.open(OpenModes.OPEN_RWCREATE);
        await rawDb.db.exec(`
            CREATE TABLE 'Reminders' (
                'id' INTEGER,
                'user' TEXT NOT NULL CHECK (trim(user) != ''),
                'end' INTEGER,
                'msg' TEXT NOT NULL CHECK (trim(msg) != ''),
                PRIMARY KEY('id' AUTOINCREMENT)
            ) STRICT;
            CREATE INDEX 'idx_Reminders_user' ON 'Reminders' ('user');
            CREATE INDEX 'idx_Reminders_end' ON 'Reminders' ('end');
        `);

        await rawDb.db.run("INSERT INTO Reminders ('user', 'end', 'msg') VALUES ('user1', 5000, 'legacy msg');");

        await rawDb.load();

        const migrationRows = Array.from(await rawDb.db.all("SELECT id FROM migrations ORDER BY id ASC;")).map(
            row => row.id
        );
        expect(migrationRows).toEqual([1, 2, 3]);

        const reminders = await rawDb.fetch("user1");
        expect(reminders).toHaveLength(1);
        expect(reminders[0]).toMatchObject({
            user: "user1",
            start: 5000,
            nextAt: 5000,
            createdAt: null,
            end: null,
            msg: "legacy msg",
            interval: null
        });

        const newReminder = new Reminder({
            user: "user1",
            start: 10000,
            nextAt: 10000,
            msg: "recurring msg",
            interval: Util.durationMillis.hour
        });
        await rawDb.add(newReminder);

        const fetchedAll = await rawDb.fetch("user1");
        expect(fetchedAll).toHaveLength(2);
        expect(fetchedAll[1].interval).toBe(Util.durationMillis.hour);
    });

    test("preserves both ledgers and the high water mark across down, up, backup and reopen", async () => {
        const db = await track(createReminderDb());
        const row = new Reminder({ user: "42", createdAt: 900, start: 1000, nextAt: 2000, interval: 1000 });
        await db.add(row);
        await db.add(row.clone());
        await db.db.run("DELETE FROM Reminders WHERE id = 2");
        const ledger = await db.db.all("SELECT id FROM revision_migrations");
        expect(ledger.length).toBeGreaterThan(0);

        await db.close();
        await fs.copyFile(path.join(tempDir, "reminders.sqlite"), path.join(tempDir, "backup.sqlite"));
        await db.migrate({ force: 2 });
        const old = await db.db.get("SELECT * FROM Reminders");
        expect(old.start).toBe(2000);
        expect(old).not.toHaveProperty("createdAt");
        expect(old).not.toHaveProperty("nextAt");

        await db.load();
        expect(await db.fetchById(row.id)).toMatchObject({ start: 2000, nextAt: 2000, createdAt: null });
        expect(await db.db.all("SELECT id FROM revision_migrations")).toEqual(ledger);
        expect((await db.db.all("PRAGMA index_list(Reminders)")).map(idx => idx.name).sort()).toEqual([
            "idx_Reminders_start",
            "idx_Reminders_user"
        ]);
        await db.removeAll(row.user);
        await db.migrate({ force: 2 });
        await db.migrate();
        const copy = row.clone();
        await db.add(copy);
        expect(copy.id).toBe(3);

        const backup = createReminderDb("backup.sqlite");
        openDatabases.push(backup);
        await backup.load();
        expect((await backup.fetchById(row.id)).getData()).toEqual(row.getData());
    });

    test("normalizes legacy blank reminder messages to null when migrating", async () => {
        const dbPath = path.join(tempDir, "blank_msg_reminders.sqlite"),
            rawDb = new ReminderDatabase(dbPath, reminderQueryPath, {
                enableWAL: false,
                migrationsPath: reminderMigrationsPath
            });
        openDatabases.push(rawDb);

        await rawDb.open(OpenModes.OPEN_RWCREATE);
        await rawDb.db.exec(`
            CREATE TABLE "Reminders" (
                "id" INTEGER,
                "user" TEXT,
                "end" INTEGER,
                "msg" TEXT,
                PRIMARY KEY("id" AUTOINCREMENT)
            );
            INSERT INTO Reminders (user, end, msg) VALUES ('u1', 5000, ''), ('u1', 6000, '   '), ('u1', 7000, ' keep ');
        `);

        await rawDb.load();

        const reminders = await rawDb.fetch("u1");
        expect(reminders.map(reminder => reminder.msg)).toEqual([null, null, " keep "]);
    });

    test("aborts an upgrade with a null anchor without replacing the old table", async () => {
        const db = await track(createReminderDb());
        await db.migrate({ force: 2 });
        await db.db.run("INSERT INTO Reminders (user, start) VALUES ('owner', NULL)");
        await expect(db.migrate()).rejects.toThrow();
        expect(await db.db.get("SELECT user, start FROM Reminders")).toEqual({ user: "owner", start: null });
        expect(await db.db.get("SELECT MAX(id) AS id FROM migrations")).toEqual({ id: 2 });
    });
});
