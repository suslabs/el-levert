import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";

let runtime, db, RevisionManager, RevisionTargetSpec, TagDatabase;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    RevisionManager = (await import("../../../../src/managers/database/revision/RevisionManager.js")).default;
    RevisionTargetSpec = (await import("../../../../src/structures/revision/RevisionTargetSpec.js")).default;
    TagDatabase = (await import("../../../../src/database/TagDatabase.js")).default;

    const queryPath = path.resolve(projRoot, "src/database/query/tag"),
        migrationsPath = path.resolve(projRoot, "src/database/migrations/tag"),
        dbPath = path.join(runtime.tempDir, "tags.sqlite");

    db = new TagDatabase(dbPath, queryPath, {
        enableWAL: false,
        migrationsPath
    });
    await db.create();
    await db.load();
}, 30000);

afterEach(async () => {
    await db?.close();
    db = null;
    await cleanupRuntime(runtime);
}, 30000);

describe("RevisionManager", () => {
    test("records create, update, delete, and computes diffs from specs", async () => {
        const spec = new RevisionTargetSpec({
                target: "thing",
                key: ["name"],
                staticFields: ["created"],
                trackedFields: ["name", "body"]
            }),
            manager = new RevisionManager(spec, db);

        const create = await manager.recordCreate({ name: "alpha", body: "one", created: 1 }, db, { actor: "u1" });
        expect(create).toMatchObject({
            operation: "create",
            changed: ["name", "body"],
            snapshot: {
                name: "alpha",
                body: "one"
            }
        });

        const update = await manager.recordUpdate(
            { name: "alpha", body: "one", created: 1 },
            { name: "beta", body: "two", created: 1 },
            db,
            { actor: "u1" }
        );
        expect(update.changed).toEqual(["name", "body"]);
        expect(update.key).toEqual({ name: "beta" });

        const skipped = await manager.recordUpdate(
            { name: "beta", body: "two", created: 1 },
            { name: "beta", body: "two", created: 1 },
            db
        );
        expect(skipped).toBeNull();

        const remove = await manager.recordDelete({ name: "beta", body: "two", created: 1 }, db);
        expect(remove).toMatchObject({
            operation: "delete",
            snapshot: null
        });

        expect(manager.diff({ body: "one" }, { body: "two" })).toEqual({
            body: {
                before: "one",
                after: "two"
            }
        });
    });

    test("supports authorless import baselines and skips baselines on no-op updates", async () => {
        const spec = new RevisionTargetSpec({
                target: "thing",
                key: ["name"],
                staticFields: ["created"],
                trackedFields: ["name", "body"]
            }),
            manager = new RevisionManager(spec, db);

        const noop = await manager.recordUpdate(
            { name: "untracked", body: "same", created: 1 },
            { name: "untracked", body: "same", created: 1 },
            db,
            { actor: "u1" }
        );
        expect(noop).toBeNull();
        expect(await manager.findSubject({ name: "untracked" }, db)).toBeNull();
        expect((await manager.list({}, { limit: 10 }, db)).totalCount).toBe(0);

        const imported = await manager.recordImport({ name: "legacy", body: "initial", created: 1 }, db, {
            actor: "u1",
            reason: "seed"
        });
        expect(manager.isBaseline(imported)).toBe(true);
        expect(imported).toMatchObject({
            operation: "import",
            actor: "none",
            reason: "seed",
            changed: ["name", "body"],
            snapshot: { name: "legacy", body: "initial" }
        });
        expect(manager.isBaseline({ operation: "update" })).toBe(false);
    });
});
