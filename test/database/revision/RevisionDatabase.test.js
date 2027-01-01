import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import "../../../setupGlobals.js";

import TagDatabase from "../../../src/database/TagDatabase.js";

import RevisionError from "../../../src/errors/RevisionError.js";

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
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-revisions-"));
});

afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("RevisionDatabase", () => {
    test("persists subjects and revisions through query-backed storage", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        const subject = await db.createSubject("tag", { name: "alpha" }, { registered: 1 });

        expect(subject).toMatchObject({
            target: "tag",
            key: { name: "alpha" },
            staticSnapshot: { registered: 1 }
        });

        const revision = await db.addRevision({
            target: "tag",
            subjectId: subject.id,
            operation: "create",
            actor: "u1",
            created: 10,
            key: { name: "alpha" },
            changed: ["body"],
            snapshot: { name: "alpha", body: "one" }
        });

        expect(revision).toMatchObject({
            operation: "create",
            actor: "u1",
            changed: ["body"],
            snapshot: { name: "alpha", body: "one" }
        });

        await db.updateSubjectKey(subject, { name: "beta" });
        expect(await db.fetchSubject("tag", { name: "beta" })).toMatchObject({ id: subject.id });
        expect(await db.fetchSubjectByRevisionKey("tag", { name: "alpha" })).toMatchObject({ id: subject.id });

        await db.markSubjectDeleted(subject, 20);
        expect(await db.fetchSubject("tag", { name: "beta" })).toBeNull();

        await db.restoreSubject(subject, { name: "beta" });
        expect(await db.fetchLatest("tag", subject.id)).toMatchObject({ id: revision.id });
        expect(await db.listRevisions({ target: "tag", actor: "u1", limit: 5 })).toHaveLength(1);

        await db.close();
    });

    test("defaults actor to unknown when omitted or whitespace", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        try {
            const subject = await db.createSubject("tag", { name: "default_actor" }, {});

            const rev1 = await db.addRevision({
                target: "tag",
                subjectId: subject.id,
                operation: "create",
                key: { name: "default_actor" },
                changed: ["body"],
                snapshot: { name: "default_actor", body: "text" }
            });

            expect(rev1.actor).toBe("unknown");

            const rev2 = await db.addRevision({
                target: "tag",
                subjectId: subject.id,
                operation: "update",
                actor: "   ",
                key: { name: "default_actor" },
                changed: ["body"],
                snapshot: { name: "default_actor", body: "text2" }
            });

            expect(rev2.actor).toBe("unknown");

            const rev3 = await db.addRevision({
                target: "tag",
                subjectId: subject.id,
                operation: "import",
                actor: "none",
                key: { name: "default_actor" },
                changed: ["body"],
                snapshot: { name: "default_actor", body: "text3" }
            });

            expect(rev3.actor).toBe("none");
        } finally {
            await db.close();
        }
    });

    test("rejects revisions with empty changed fields", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        try {
            const subject = await db.createSubject("tag", { name: "empty_changed" }, {});

            await expect(
                db.addRevision({
                    target: "tag",
                    subjectId: subject.id,
                    operation: "update",
                    key: { name: "empty_changed" },
                    changed: [],
                    snapshot: { name: "empty_changed", body: "text" }
                })
            ).rejects.toThrow(RevisionError);

            await expect(
                db.addRevision({
                    target: "tag",
                    subjectId: subject.id,
                    operation: "update",
                    key: { name: "empty_changed" },
                    snapshot: { name: "empty_changed", body: "text" }
                })
            ).rejects.toThrow(RevisionError);
        } finally {
            await db.close();
        }
    });

    test("seeds revision migrations on create and safely re-loads", async () => {
        const db = createDb("create_load.sqlite");
        await db.create();
        await db.load();

        const subject = await db.createSubject("tag", { name: "fresh" }, {});

        const rev = await db.addRevision({
            target: "tag",
            subjectId: subject.id,
            operation: "create",
            key: { name: "fresh" },
            changed: ["body"],
            snapshot: { name: "fresh", body: "one" }
        });

        expect(rev.subjectIndex).toBe(1);

        await db.load();

        const fetched = await db.fetchRevisionBySubjectIndex("tag", subject.id, 1);
        expect(fetched).toMatchObject({ id: rev.id, subjectIndex: 1 });

        await db.close();
    });

    test("migrates duplicate binary bodies without losing text-to-binary changes", async () => {
        const db = createDb();
        await db.create();
        await db.load();

        try {
            const key = { name: "mixed" };
            const subject = await db.createSubject("tag", key, {});
            const snapshots = [
                { body: "before", bin: null },
                { body: { 0: 1 }, bin: "AQ==" },
                { body: { 0: 2 }, bin: "Ag==" }
            ];
            const revisions = [];

            for (const [i, data] of snapshots.entries()) {
                revisions.push(
                    await db.addRevision({
                        target: "tag",
                        subjectId: subject.id,
                        operation: i === 0 ? "create" : "update",
                        key,
                        changed: i === 0 ? ["body"] : ["body", "bin"],
                        snapshot: { ...key, ...data }
                    })
                );
            }

            await db.db.run("DELETE FROM revision_migrations WHERE id = 3;");
            await db.load();

            const [text, conversion, edit] = await Promise.all(
                revisions.map(revision => db.fetchRevision(revision.id))
            );
            expect(text.snapshot).toMatchObject({ body: "before", bin: null });
            expect(conversion.snapshot).toMatchObject({ body: null, bin: "AQ==" });
            expect(conversion.changed).toEqual(["body", "bin"]);
            expect(edit.snapshot).toMatchObject({ body: null, bin: "Ag==" });
            expect(edit.changed).toEqual(["bin"]);
        } finally {
            await db.close();
        }
    });

    test("clears revision range without deleting earlier revisions on the same subject", async () => {
        const db = createDb("range_clear.sqlite");
        await db.create();
        await db.load();

        try {
            const subject = await db.createSubject("tag", { name: "range_tag" }, {});

            for (let i = 1; i <= 5; i++) {
                await db.addRevision({
                    target: "tag",
                    subjectId: subject.id,
                    operation: i === 1 ? "create" : "update",
                    key: { name: "range_tag" },
                    changed: ["body"],
                    snapshot: { name: "range_tag", body: `v${i}` }
                });
            }

            const beforeClear = await db.listRevisions({ target: "tag", subjectId: subject.id, limit: 10 });
            expect(beforeClear).toHaveLength(5);

            await db.clear("tag", {
                subjectId: subject.id,
                fromId: 3,
                toId: 4
            });

            const afterClear = await db.listRevisions({ target: "tag", subjectId: subject.id, limit: 10 });
            const remainingIndices = afterClear.map(r => r.subjectIndex).sort((a, b) => a - b);
            expect(remainingIndices).toEqual([1, 2, 5]);
        } finally {
            await db.close();
        }
    });

    test("fetches revisions by explicit IDs, reversed range, and mixed selection", async () => {
        const db = createDb("selection.sqlite");
        await db.create();
        await db.load();

        try {
            const tagSubject = await db.createSubject("tag", { name: "t1" }, {});
            const permSubject = await db.createSubject("perm_group", { name: "g1" }, {});

            const tagRevs = [];

            for (let i = 1; i <= 4; i++) {
                tagRevs.push(
                    await db.addRevision({
                        target: "tag",
                        subjectId: tagSubject.id,
                        operation: i === 1 ? "create" : "update",
                        key: { name: "t1" },
                        changed: ["body"],
                        snapshot: { name: "t1", body: `v${i}` }
                    })
                );
            }

            const permRev = await db.addRevision({
                target: "perm_group",
                subjectId: permSubject.id,
                operation: "create",
                key: { name: "g1" },
                changed: ["level"],
                snapshot: { name: "g1", level: 5 }
            });

            expect(await db.fetchRevisionsByIds([])).toEqual([]);
            expect((await db.fetchRevisionsByIds([tagRevs[2].id, tagRevs[0].id])).map(r => r.id)).toEqual([
                tagRevs[0].id,
                tagRevs[2].id
            ]);
            expect((await db.fetchRevisionsByRange(tagRevs[3].id, tagRevs[1].id)).map(r => r.id)).toEqual([
                tagRevs[1].id,
                tagRevs[2].id,
                tagRevs[3].id
            ]);

            const mixed = await db.fetchRevisionsBySelection(
                { ids: [tagRevs[0].id, permRev.id, 999], ranges: [{ from: tagRevs[2].id, to: permRev.id }] },
                ["tag"]
            );

            expect(mixed.revisions.map(r => r.id)).toEqual([tagRevs[0].id, tagRevs[2].id, tagRevs[3].id]);
            expect(mixed.missingIds).toEqual([permRev.id, 999]);
        } finally {
            await db.close();
        }
    });

    test("clears single subject revision by subjectIndex without deleting matching global id", async () => {
        const db = createDb("single_clear.sqlite");
        await db.create();
        await db.load();

        try {
            const firstSubject = await db.createSubject("tag", { name: "first" }, {});
            const firstRev = await db.addRevision({
                target: "tag",
                subjectId: firstSubject.id,
                operation: "create",
                key: { name: "first" },
                changed: ["body"],
                snapshot: { name: "first", body: "a" }
            });

            const secondSubject = await db.createSubject("tag", { name: "second" }, {});
            const secondRev = await db.addRevision({
                target: "tag",
                subjectId: secondSubject.id,
                operation: "create",
                key: { name: "second" },
                changed: ["body"],
                snapshot: { name: "second", body: "b" }
            });
            await db.addRevision({
                target: "tag",
                subjectId: secondSubject.id,
                operation: "update",
                key: { name: "second" },
                changed: ["body"],
                snapshot: { name: "second", body: "b2" }
            });

            expect(secondRev.id).toBe(2);
            expect(firstRev.id).toBe(1);

            await db.clear("tag", {
                subjectId: secondSubject.id,
                id: 2
            });

            const remaining = await db.listRevisions({ target: "tag", subjectId: secondSubject.id, limit: 10 });
            expect(remaining.map(r => r.subjectIndex)).toEqual([1]);

            await db.clear("tag", {
                subjectId: firstSubject.id,
                id: 2
            });

            const stillThere = await db.listRevisions({ target: "tag", subjectId: firstSubject.id, limit: 10 });
            expect(stillThere.map(r => r.subjectIndex)).toEqual([1]);
        } finally {
            await db.close();
        }
    });

    test("filters out hidden operations across listRevisions and countRevisions", async () => {
        const db = createDb("hidden_ops.sqlite");
        await db.create();
        await db.load();

        try {
            const subject = await db.createSubject("tag", { name: "h1" }, {});

            for (const operation of ["import", "update", "delete", "revert"]) {
                await db.addRevision({
                    target: "tag",
                    subjectId: subject.id,
                    operation,
                    actor: operation === "import" ? "none" : "u1",
                    key: { name: "h1" },
                    changed: ["body"],
                    snapshot: operation === "delete" ? null : { name: "h1", body: operation }
                });
            }

            const base = { target: "tag", limit: 10 };
            expect(await db.countRevisions({ ...base, hidden: null })).toBe(4);
            expect(await db.countRevisions({ ...base, hidden: [] })).toBe(4);

            const noImport = await db.listRevisions({ ...base, hidden: "import" });
            expect(noImport.map(r => r.operation)).toEqual(["revert", "delete", "update"]);
            expect(await db.countRevisions({ ...base, hidden: "import" })).toBe(3);

            const filtered = await db.listRevisions({ ...base, hidden: ["import", "update"] });
            expect(filtered.map(r => r.operation)).toEqual(["revert", "delete"]);
            expect(await db.countRevisions({ ...base, hidden: ["import", "update"] })).toBe(2);
        } finally {
            await db.close();
        }
    });
});
