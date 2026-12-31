import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import "../../setupGlobals.js";

import UserDatabase from "../../src/database/UserDatabase.js";
import UserRecord from "../../src/structures/user/UserRecord.js";

let dir, db;

function openDatabase() {
    return new UserDatabase(path.join(dir, "users.db"), path.resolve(projRoot, "src/database/query/user"), {
        migrationsPath: path.resolve(projRoot, "src/database/migrations/user"),
        enableWAL: false
    });
}

function observe(id, username, now, globalName = null) {
    return UserRecord.fromUser({ id, username, globalName, bot: true }, null, now);
}

beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "levert-users-"));
    db = openDatabase();
});

afterEach(async () => {
    if (db.db !== null) {
        await db.close();
    }

    await fs.rm(dir, { recursive: true, force: true });
});

test.each(["create", "migrate"])("%s supports indexed names, keyset pages and reopening", async mode => {
    if (mode === "create") {
        await db.create();
    } else {
        await fs.writeFile(db.dbPath, "");
    }

    await db.load();
    expect(await db.db.all("SELECT id FROM migrations")).toMatchObject([{ id: 1 }]);
    const first = observe("100000000000000001", "Éva", 10, "Shared");
    const second = observe("100000000000000002", "shared", 11, "ÉVA");
    await db.upsertMany([first, second]);
    await db.close();

    db = openDatabase();
    await db.load();
    const rows = await db.fetchMany([first.id, first.id, "absent"]);
    expect(rows).toHaveLength(1);
    expect(rows[0].getData()).toEqual(first.getData());
    expect(rows[0].source).toBe("stored");
    expect(rows[0]).not.toHaveProperty("usernameKey");
    expect(await db.findByName("e\u0301va")).toHaveLength(2);
    expect(await db.findByName("SHARED")).toHaveLength(2);
    const [page] = await db.listNames("", 1);
    expect(page).toEqual({ id: first.id, username: "Éva", globalName: "Shared" });
    expect(await db.listNames(page.id, 1)).toMatchObject([{ id: second.id }]);
    expect(await db.listNames(second.id, 1)).toEqual([]);
});

test("throttles sightings, preserves timestamps and accepts a same-tick rename and name clear", async () => {
    await db.create();
    await db.load();
    await db.upsertMany([observe("1", "new", 10, "Global")]);
    expect((await db.upsertMany([observe("1", "new", 11, "Global")], 5)).changes).toBe(0);
    await db.upsertMany([observe("1", "new", 15, "Global")], 5);
    await db.upsertMany([observe("1", "stale", 5)]);
    expect(await db.fetchMany(["1"])).toMatchObject([
        { username: "new", globalName: "Global", firstSeen: 5, lastSeen: 15, updatedAt: 10 }
    ]);

    const changed = observe("1", "renamed", 15);
    changed.bot = false;
    await db.upsertMany([changed]);
    expect(await db.findByName("global")).toEqual([]);
    expect(await db.findByName("new")).toEqual([]);
    expect(await db.findByName("renamed")).toMatchObject([
        { globalName: null, bot: false, firstSeen: 5, lastSeen: 15, updatedAt: 15 }
    ]);
});

test("rolls back the full statement and accepts a corrected retry", async () => {
    await db.create();
    await db.load();
    expect(await db.fetchMany([])).toEqual([]);
    expect((await db.upsertMany([])).changes).toBe(0);
    const records = [observe("1", "alice", 1), observe("2", "", 2)];
    await expect(db.upsertMany(records)).rejects.toThrow();
    expect(await db.fetchMany(["1", "2"])).toEqual([]);
    records[1].username = "bob";
    expect((await db.upsertMany(records)).changes).toBe(2);
});
