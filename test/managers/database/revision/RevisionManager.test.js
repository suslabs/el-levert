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
});
