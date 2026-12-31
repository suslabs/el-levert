import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import "../../setupGlobals.js";

import TagDatabase from "../../src/database/TagDatabase.js";
import OpenModes from "../../src/database/drivers/sqlite/OpenModes.js";
import Tag from "../../src/structures/tag/Tag.js";

import ArrayUtil from "../../src/util/ArrayUtil.js";

const queryPath = path.resolve(projRoot, "src/database/query/tag");
const migrationsPath = path.resolve(projRoot, "src/database/migrations/tag");

let tempDir;

function createDb(filename = "tags.sqlite") {
    const dbPath = path.join(tempDir, filename);
    return new TagDatabase(dbPath, queryPath, {
        enableWAL: false,
        migrationsPath
    });
}

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-db-"));
});

afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("TagDatabase", () => {
    test("covers current-schema CRUD, quotas, counts, dumps, leaderboards, and prefix search", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        await db.quotaCreate("u1");
        await db.quotaCreate("u2");
        await db.quotaSet("u1", 4.5, 0);
        await db.quotaSet("u2", 2.5, 0);

        const plain = new Tag({ name: "plain", body: "body", owner: "u1" });
        const alias = new Tag({ name: "alias", owner: "u1" });
        alias.aliasTo(plain, "extra");

        const script = new Tag({ name: "script1", body: "console.log(1)", owner: "u2", meta: { type: "ivm" } });
        const oldie = new Tag({ name: "oldie", body: "old", owner: "u1", meta: { version: "old" } });

        await db.add(plain);
        await db.add(alias);
        await db.add(script);
        await db.add(oldie);

        let rawType = await db.db.get("SELECT hex(type) AS typeHex FROM Tags WHERE name = $name", {
            $name: "script1"
        });
        expect(rawType).toEqual({
            typeHex: "03"
        });

        rawType = await db.db.get("SELECT hex(type) AS typeHex FROM Tags WHERE name = $name", {
            $name: "oldie"
        });
        expect(rawType).toEqual({
            typeHex: "00"
        });

        expect(await db.usageFetch("plain")).toBe(0);
        await db.usageIncrement("plain");
        await db.usageIncrement("plain");
        expect(await db.usageFetch("plain")).toBe(2);
        expect(await db.usageLeaderboard(5)).toEqual([expect.objectContaining({ name: "plain", count: 2 })]);

        expect(await db.fetch("missing")).toBeNull();
        expect(await db.fetch("plain")).toMatchObject({ body: "body", owner: "u1" });

        await db.updateProps(plain.name, plain.clone({ body: "updated" }));
        expect(await db.fetch("plain")).toMatchObject({ body: "updated" });

        await db.updateProps(
            "plain",
            new Tag({
                name: "plain2",
                body: "moved",
                owner: "u2",
                args: "args",
                meta: { type: "vm2" }
            })
        );
        expect(await db.fetch("plain")).toBeNull();
        expect(await db.fetch("plain2")).toMatchObject({ body: "moved", owner: "u2", args: "args" });
        expect(await db.usageFetch("plain")).toBeNull();
        expect(await db.usageFetch("plain2")).toBe(2);

        const fetchedOldie = await db.fetch("oldie");
        const transferred = fetchedOldie.clone({ owner: "u2" }).setNew();
        await db.updateProps(fetchedOldie.name, transferred);
        expect(await db.fetch("oldie")).toMatchObject({ owner: "u2" });

        const fetchedAlias = await db.fetch("alias");
        await db.updateProps(fetchedAlias.name, fetchedAlias.clone({ name: "alias2" }));
        expect(await db.fetch("alias")).toBeNull();
        expect(await db.fetch("alias2")).toMatchObject({ aliasName: "plain" });
        expect(await db.usageFetch("alias")).toBeNull();
        expect(await db.usageFetch("alias2")).toBe(0);

        expect(await db.updateAliases("plain", "plain2")).toEqual([
            expect.objectContaining({ name: "alias2", aliasName: "plain2" })
        ]);
        expect(await db.fetch("alias2")).toMatchObject({ aliasName: "plain2" });

        expect(await db.dump()).toEqual(["alias2", "oldie", "plain2", "script1"]);
        expect(await db.dump(Tag.getFlag([false, "script"]))).toEqual(["alias2", "oldie"]);
        expect(await ArrayUtil.fromAsync(db.fullDump(), tag => tag.name)).toEqual([
            "alias2",
            "oldie",
            "plain2",
            "script1"
        ]);
        expect(await ArrayUtil.fromAsync(db.fullDump(Tag.getFlag([false, "script"])), tag => tag.name)).toEqual([
            "alias2",
            "oldie"
        ]);
        expect((await db.searchDump()).map(tag => tag.name).sort()).toEqual(["oldie", "plain2", "script1"]);
        expect(["alias2", "oldie", "plain2", "script1"]).toContain((await db.random()).name);
        expect(await db.searchWithPrefix("pl")).toEqual(["plain2"]);
        expect((await db.list("u2")).map(tag => tag.name)).toEqual(["oldie", "plain2", "script1"]);

        await db.quotaSet("u1", 4.5, 1);
        await db.quotaSet("u2", 2.5, 3);

        expect(await db.count()).toBe(4);
        expect(await db.count("u2")).toBe(3);
        expect(await db.count("u2", Tag.getFlag("script"))).toBe(2);
        expect(await db.count("u2", Tag.getFlag([false, "new"]))).toBe(0);

        expect(await db.countLeaderboard(5)).toEqual([
            expect.objectContaining({ user: "u2", count: 3 }),
            expect.objectContaining({ user: "u1", count: 1 })
        ]);

        expect(await db.quotaFetch("missing")).toBeNull();
        expect(await db.quotaFetch("u1")).toEqual({ quota: 4.5, count: 1 });
        expect(await db.sizeLeaderboard(5)).toEqual([
            expect.objectContaining({ user: "u1", quota: 4.5 }),
            expect.objectContaining({ user: "u2", quota: 2.5 })
        ]);

        expect(await db.quotaUserLeaderboard("u1")).toEqual({
            count: 1,
            quota: 4.5,
            countPos: 2,
            sizePos: 1
        });
        expect(await db.quotaUserLeaderboard("u2")).toEqual({
            count: 3,
            quota: 2.5,
            countPos: 1,
            sizePos: 2
        });
        expect(await db.quotaUserLeaderboard("missing")).toBeNull();

        const topTags = await db.topUserTags("u1", 5);
        expect(topTags.length).toBeGreaterThan(0);
        expect(topTags[0].owner).toBe("u1");
        expect(typeof topTags[0].uses).toBe("number");

        await db.delete(await db.fetch("script1"));
        expect(await db.fetch("script1")).toBeNull();
        expect(await db.usageFetch("script1")).toBe(0);

        await db.delete(await db.fetch("plain2"));
        expect(await db.usageFetch("plain2")).toBe(2);

        await db.add(new Tag({ name: "plain2", body: "restored", owner: "u2" }));
        expect(await db.usageFetch("plain2")).toBe(2);

        const migrationRows = Array.from(await db.db.all("SELECT id FROM migrations ORDER BY id ASC;")).map(
            row => row.id
        );
        expect(migrationRows).toEqual([1, 2, 3]);

        await db.open(OpenModes.OPEN_READWRITE);
        await db.close();
    });

    test("checks tag existence for single and multiple names without fetching full tags", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        await db.quotaCreate("u1");
        await db.add(new Tag({ name: "alpha", body: "body", owner: "u1" }));
        await db.add(new Tag({ name: "beta", body: "body", owner: "u1" }));

        expect(await db.exists("alpha")).toBe(true);
        expect(await db.exists("missing")).toBe(false);
        expect(await db.exists(["alpha", "missing", "beta"])).toEqual([true, false, true]);
        expect(await db.exists([])).toEqual([]);

        await db.close();
    });

    test("uses cached quota counts for unfiltered user counts", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        await db.quotaCreate("u1");
        await db.quotaCreate("u2");
        await db.quotaSet("u1", 0, 99);
        await db.quotaSet("u2", 0, 5);

        await db.add(new Tag({ name: "alpha", body: "body", owner: "u1" }));
        await db.add(new Tag({ name: "script1", body: "console.log(1)", owner: "u1", meta: { type: "ivm" } }));
        await db.add(new Tag({ name: "beta", body: "body", owner: "u2" }));

        expect(await db.count("u1")).toBe(99);
        expect(await db.count("u1", Tag.getFlag("script"))).toBe(1);
        expect(await db.countLeaderboard(5)).toEqual([
            expect.objectContaining({ user: "u1", count: 99 }),
            expect.objectContaining({ user: "u2", count: 5 })
        ]);

        await db.close();
    });

    test("stores empty aliasName and args as null but initializes tags with empty strings", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        await db.quotaCreate("user");
        const tag = new Tag({ name: "plain", body: "body", owner: "user" });
        await db.add(tag);

        const raw = await db.db.get("SELECT aliasName, args FROM Tags WHERE name = $name", {
            $name: "plain"
        });
        expect(raw.aliasName).toBeNull();
        expect(raw.args).toBeNull();

        const fetched = await db.fetch("plain");
        expect(fetched.aliasName).toBe("");
        expect(fetched.args).toBe("");

        await db.close();
    });

    test("writes scalar aliasName and resolves alias rows from a fresh database", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        await db.quotaCreate("user");
        const target = new Tag({ name: "target", body: "body", owner: "user" });
        const alias = new Tag({ name: "alias", owner: "user" });
        alias.aliasTo(target, "extra");

        await db.add(target);
        await db.add(alias);

        const raw = await db.db.get("SELECT aliasName, args FROM Tags WHERE name = $name", {
            $name: "alias"
        });
        expect(raw.aliasName).toBe("target");
        expect(raw.args).toBe("extra");

        const fetched = await db.fetch("alias");
        expect(fetched.aliasName).toBe("target");
        expect(fetched.hops).toEqual(["alias", "target"]);

        await db.close();
    });

    test("migrates the pre-refactor tag schema and uses the current aliasName queries after load", async () => {
        const db = createDb();
        await db.open(OpenModes.OPEN_RWCREATE);
        await db.db.exec(`
            CREATE TABLE 'Quotas' (
                'user' TEXT,
                'quota' REAL,
                PRIMARY KEY('user')
            ) STRICT;
            CREATE TABLE 'Tags' (
                'hops' TEXT,
                'name' TEXT,
                'body' TEXT,
                'owner' TEXT,
                'args' TEXT,
                'registered' INTEGER,
                'lastEdited' INTEGER,
                'type' INTEGER,
                PRIMARY KEY('name')
            ) STRICT;
        `);
        await db.db.run("INSERT INTO Quotas VALUES ($user, $quota);", {
            $user: "user",
            $quota: 12.5
        });

        await db.db.run("INSERT INTO Tags VALUES ($hops, $name, $body, $owner, $args, 0, 0, 1);", {
            $hops: "chain,target,final",
            $name: "chain",
            $body: "",
            $owner: "user",
            $args: null
        });
        await db.db.run("INSERT INTO Tags VALUES ($hops, $name, $body, $owner, $args, 0, 0, 1);", {
            $hops: "plain",
            $name: "plain",
            $body: "body",
            $owner: "user",
            $args: ""
        });

        await db.load();

        const tagColumns = Array.from(await db.db.all("PRAGMA table_info(Tags);")).map(row => row.name);
        const quotaColumns = Array.from(await db.db.all("PRAGMA table_info(Quotas);")).map(row => row.name);

        expect(tagColumns).toContain("aliasName");
        expect(tagColumns).not.toContain("hops");
        expect(quotaColumns).toContain("count");

        let raw = await db.db.get("SELECT aliasName FROM Tags WHERE name = $name", {
            $name: "chain"
        });
        expect(raw.aliasName).toBe("target");

        raw = await db.db.get("SELECT aliasName FROM Tags WHERE name = $name", {
            $name: "plain"
        });
        expect(raw.aliasName).toBeNull();

        raw = await db.db.get("SELECT count FROM Quotas WHERE user = $user", {
            $user: "user"
        });
        expect(raw.count).toBe(2);

        raw = await db.db.get("SELECT count FROM Usage WHERE name = $name", {
            $name: "chain"
        });
        expect(raw.count).toBe(0);

        const chain = await db.fetch("chain");
        expect(chain.aliasName).toBe("target");
        expect(chain.hops).toEqual(["chain", "target"]);
        expect(await db.count("user")).toBe(2);

        const alias = new Tag({ name: "new_alias", body: "", owner: "user", aliasName: "target" });
        await db.add(alias);

        raw = await db.db.get("SELECT aliasName FROM Tags WHERE name = $name", {
            $name: "new_alias"
        });
        expect(raw.aliasName).toBe("target");
        expect(await db.fetch("new_alias")).toMatchObject({ aliasName: "target" });

        await db.updateAliases("target", "renamed");

        raw = await db.db.get("SELECT aliasName FROM Tags WHERE name = $name", {
            $name: "chain"
        });
        expect(raw.aliasName).toBe("renamed");

        raw = await db.db.get("SELECT aliasName FROM Tags WHERE name = $name", {
            $name: "new_alias"
        });
        expect(raw.aliasName).toBe("renamed");

        raw = await db.db.get("SELECT hex(type) AS typeHex FROM Tags WHERE name = $name", {
            $name: "chain"
        });
        expect(raw).toEqual({
            typeHex: "01"
        });

        const migrationRows = Array.from(await db.db.all("SELECT id FROM migrations ORDER BY id ASC;")).map(
            row => row.id
        );
        expect(migrationRows).toEqual([1, 2, 3]);

        await db.close();
    });

    test("migrates the current integer tag schema to blob storage without treating fresh dbs as migrated", async () => {
        const db = createDb();
        await db.open(OpenModes.OPEN_RWCREATE);
        await db.db.exec(`
            CREATE TABLE 'Quotas' (
                'user' TEXT,
                'quota' REAL,
                'count' INTEGER,
                PRIMARY KEY('user')
            ) STRICT;
            CREATE TABLE 'Tags' (
                'aliasName' TEXT DEFAULT NULL,
                'name' TEXT,
                'body' TEXT,
                'owner' TEXT,
                'args' TEXT DEFAULT NULL,
                'registered' INTEGER,
                'lastEdited' INTEGER,
                'type' INTEGER,
                PRIMARY KEY('name'),
                FOREIGN KEY('owner') REFERENCES Quotas('user')
            ) STRICT;
            CREATE TABLE 'Usage' (
                'name' TEXT,
                'count' INTEGER,
                PRIMARY KEY('name')
            ) STRICT;
        `);

        await db.db.run("INSERT INTO Quotas VALUES ($user, $quota, $count);", {
            $user: "user",
            $quota: 2,
            $count: 1
        });
        await db.db.run(
            "INSERT INTO Tags (aliasName, name, body, owner, args, registered, lastEdited, type) VALUES ($aliasName, $name, $body, $owner, $args, 1, 2, $type);",
            {
                $aliasName: null,
                $name: "scripted",
                $body: "return 1;",
                $owner: "user",
                $args: null,
                $type: 3
            }
        );
        await db.db.run("INSERT INTO Usage VALUES ($name, $count);", {
            $name: "scripted",
            $count: 4
        });
        await db.db.run(
            "CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, up TEXT NOT NULL, down TEXT NOT NULL);"
        );
        await db.db.run("INSERT INTO migrations (id, name, up, down) VALUES (1, 'pre-refactor-tag-schema', '', '');");

        await db.load();

        const tagColumns = Array.from(await db.db.all("PRAGMA table_info(Tags);")).map(
            row => `${row.name}:${row.type}`
        );
        expect(tagColumns).toContain("type:BLOB");

        const indexes = Array.from(await db.db.all("PRAGMA index_list(Tags);")).map(row => row.name);
        expect(indexes).toEqual(
            expect.arrayContaining(["idx_Tags_owner", "idx_Tags_aliasName", "idx_Tags_type", "idx_Tags_owner_type"])
        );

        const indexSql = Array.from(
            await db.db.all("SELECT sql FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_Tags_%type';")
        ).map(row => row.sql);

        expect(indexSql).toEqual(
            expect.arrayContaining([
                "CREATE INDEX 'idx_Tags_type' ON 'Tags' ('type')",
                "CREATE INDEX 'idx_Tags_owner_type' ON 'Tags' ('owner', 'type')"
            ])
        );
        expect(indexSql.join("\n")).not.toContain("blob" + "_to_int");

        const dumpSql = (await fs.readFile(path.join(queryPath, "tag/dump.sql"), "utf8")).replace(/;\s*$/, ""),
            countSql = (await fs.readFile(path.join(queryPath, "tag/count.sql"), "utf8")).replace(/;\s*$/, ""),
            typePlan = Array.from(
                await db.db.all(`EXPLAIN QUERY PLAN ${dumpSql}`, {
                    $types: JSON.stringify(["03"])
                })
            ),
            ownerTypePlan = Array.from(
                await db.db.all(`EXPLAIN QUERY PLAN ${countSql}`, {
                    $user: "user",
                    $types: JSON.stringify(["03"])
                })
            );

        expect(typePlan.some(row => row.detail.includes("idx_Tags_type"))).toBe(true);
        expect(ownerTypePlan.some(row => row.detail.includes("idx_Tags_type"))).toBe(true);

        const raw = await db.db.get("SELECT hex(type) AS typeHex FROM Tags WHERE name = $name", {
            $name: "scripted"
        });
        expect(raw).toEqual({
            typeHex: "03"
        });

        const migrationRows = Array.from(await db.db.all("SELECT id FROM migrations ORDER BY id ASC;")).map(
            row => row.id
        );
        expect(migrationRows).toEqual([1, 2, 3]);

        await db.close();
    });

    test("migrates a totally unmigrated legacy database all the way to latest schema", async () => {
        const dbPath = path.join(tempDir, "totally_unmigrated_tags.sqlite");
        const rawDb = new TagDatabase(dbPath, queryPath, {
            enableWAL: false,
            migrationsPath
        });

        await rawDb.open(OpenModes.OPEN_RWCREATE);
        await rawDb.db.exec(`
            CREATE TABLE 'Quotas' (
                'user' TEXT,
                'quota' REAL,
                PRIMARY KEY('user')
            ) STRICT;

            CREATE TABLE 'Tags' (
                'hops' TEXT,
                'name' TEXT,
                'body' TEXT,
                'owner' TEXT,
                'args' TEXT,
                'registered' INTEGER,
                'lastEdited' INTEGER,
                'type' INTEGER,
                PRIMARY KEY('name'),
                FOREIGN KEY('owner') REFERENCES Quotas('user')
            ) STRICT;

            CREATE INDEX 'idx_Tags_owner' ON 'Tags' ('owner');
            CREATE INDEX 'idx_Tags_hops' ON 'Tags' ('hops');
        `);

        await rawDb.db.run("INSERT INTO Quotas ('user', 'quota') VALUES ('u1', 10.0);");
        await rawDb.db.run("INSERT INTO Quotas ('user', 'quota') VALUES ('u2', 5.0);");

        await rawDb.db.run(
            "INSERT INTO Tags ('hops', 'name', 'body', 'owner', 'args', 'registered', 'lastEdited', 'type') VALUES ('t1', 't1', 'plain body', 'u1', NULL, 100, 200, 0);"
        );
        await rawDb.db.run(
            "INSERT INTO Tags ('hops', 'name', 'body', 'owner', 'args', 'registered', 'lastEdited', 'type') VALUES ('t2,t1', 't2', NULL, 'u1', 'arg', 105, NULL, 0);"
        );
        await rawDb.db.run(
            "INSERT INTO Tags ('hops', 'name', 'body', 'owner', 'args', 'registered', 'lastEdited', 'type') VALUES ('', 't3', 'console.log(1)', 'u2', NULL, 110, 210, 3);"
        );

        await rawDb.close();

        const db = new TagDatabase(dbPath, queryPath, {
            enableWAL: false,
            migrationsPath
        });

        try {
            await db.load();

            const migrationRows = Array.from(await db.db.all("SELECT id FROM migrations ORDER BY id ASC;")).map(
                row => row.id
            );
            expect(migrationRows).toEqual([1, 2, 3]);

            const revMigrationRows = Array.from(
                await db.db.all("SELECT id FROM revision_migrations ORDER BY id ASC;")
            ).map(row => row.id);
            expect(revMigrationRows).toEqual([1, 2, 3]);

            const t1 = await db.fetch("t1");
            expect(t1).toMatchObject({
                name: "t1",
                body: "plain body",
                owner: "u1",
                aliasName: "",
                bin: null
            });
            expect(t1.type.buffer).toEqual(new Uint8Array([0]));

            const t2 = await db.fetch("t2");
            expect(t2).toMatchObject({
                name: "t2",
                aliasName: "t1",
                owner: "u1"
            });

            const t3 = await db.fetch("t3");
            expect(t3).toMatchObject({
                name: "t3",
                body: "console.log(1)",
                owner: "u2"
            });
            expect(t3.type.buffer).toEqual(new Uint8Array([3]));

            expect(await db.quotaFetch("u1")).toMatchObject({
                count: 2,
                quota: 10.0
            });
            expect(await db.quotaFetch("u2")).toMatchObject({
                count: 1,
                quota: 5.0
            });

            expect(await db.usageFetch("t1")).toBe(0);

            const binaryTag = new Tag({
                name: "binary_tag",
                bin: Buffer.from("binary_payload"),
                owner: "u1",
                meta: { type: "binary" }
            });
            await db.add(binaryTag);

            const fetchedBinary = await db.fetch("binary_tag");
            expect(fetchedBinary.bin).toEqual(Buffer.from("binary_payload"));

            const subject = await db.createSubject("tag", { name: "t1" }, { registered: 100 });
            const rev = await db.addRevision({
                target: "tag",
                subjectId: subject.id,
                operation: "update",
                actor: "u1",
                key: { name: "t1" },
                changed: ["body"],
                snapshot: { name: "t1", body: "updated plain body" }
            });
            expect(rev.subjectIndex).toBe(1);
        } finally {
            await db.close();
        }
    });

    test("escapes LIKE wildcards in prefix search and keeps usage on same-name rename", async () => {
        const db = createDb("escape_and_usage.sqlite");
        await db.create();
        await db.load();

        try {
            await db.quotaCreate("u1");
            await db.add(new Tag({ name: "a_b", body: "exact", owner: "u1" }));
            await db.add(new Tag({ name: "axb", body: "other", owner: "u1" }));
            await db.usageIncrement("a_b");

            expect(await db.searchWithPrefix("a_")).toEqual(["a_b"]);

            await db.usageRename("a_b", "a_b");
            expect(await db.usageFetch("a_b")).toBe(1);
        } finally {
            await db.close();
        }
    });

    test("orders tied quota leaderboards deterministically and preserves high tag type bytes on 002 downgrade", async () => {
        const db = createDb("leaderboard_and_down.sqlite");
        await db.create();
        await db.load();

        try {
            await db.quotaCreate("charlie");
            await db.quotaCreate("alpha");
            await db.quotaCreate("bravo");
            await db.quotaSet("charlie", 10, 2);
            await db.quotaSet("alpha", 10, 2);
            await db.quotaSet("bravo", 10, 2);

            expect((await db.countLeaderboard(10)).map(row => row.user)).toEqual(["alpha", "bravo", "charlie"]);
            expect((await db.sizeLeaderboard(10)).map(row => row.user)).toEqual(["alpha", "bravo", "charlie"]);

            await db.add(new Tag({ name: "ts_tag", body: "1", owner: "alpha", meta: { type: "ivm", language: "ts" } }));
            await db.add(
                new Tag({
                    name: "bin_tag",
                    bin: Buffer.from("hi"),
                    owner: "alpha",
                    meta: { type: "binary" }
                })
            );
            const hiddenTag = new Tag({
                name: "hid_tag",
                body: "secret",
                owner: "alpha"
            });
            hiddenTag.setHidden(true);
            await db.add(hiddenTag);

            await db.migrate({ force: 1 });
            const rows = await db.db.all("SELECT name, type FROM Tags ORDER BY name ASC");
            expect(rows).toEqual([
                { name: "bin_tag", type: 0x31 },
                { name: "hid_tag", type: 0x21 },
                { name: "ts_tag", type: 0x0b }
            ]);
        } finally {
            await db.close();
        }
    });
});
