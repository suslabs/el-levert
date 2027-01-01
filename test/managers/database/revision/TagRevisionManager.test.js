import { afterEach, beforeEach, describe, expect, test } from "vitest";

import Tag from "../../../../src/structures/tag/Tag.js";

import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";

let runtime;
let TagManager;
let managers = [];

async function createManager() {
    const manager = new TagManager(true);
    managers.push(manager);

    await manager.load();
    return manager;
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    TagManager = (await import("../../../../src/managers/database/TagManager.js")).default;
    managers = [];
});

afterEach(async () => {
    for (const manager of managers) {
        await manager?.unload();
    }

    await cleanupRuntime(runtime);
});

describe("TagRevisionManager", () => {
    test("tracks binary changes once and restores the original bytes", async () => {
        const manager = await createManager();
        const original = Buffer.from([1, 2, 3]);
        const edited = Buffer.from([4, 5, 6]);
        const meta = { type: "binary" };
        const tag = await manager.add("binary", original, "u1", meta, true, { actor: "u1" });
        await manager.edit(tag, edited, meta, true, { actor: "u1" });

        const subject = await manager.revisions.findSubject("binary");
        const update = await manager.revisions.fetchLatest(subject);
        const detail = await manager.auditDetail(update.id);

        expect(detail.previous.snapshot).toMatchObject({ body: null, bin: original.toString("base64") });
        expect(update.snapshot).toMatchObject({ body: null, bin: edited.toString("base64") });
        expect(update.changed).toEqual(["bin"]);
        expect(detail.diff).toEqual({ bin: { before: original, after: edited } });

        await manager.revert("binary", null, "u1", { actor: "u1" });
        expect((await manager.fetch("binary")).bin).toEqual(original);

        const revert = await manager.revisions.fetchLatest(subject);
        expect(revert.changed).toEqual(["bin"]);
        expect(revert.snapshot).toMatchObject({ body: null, bin: original.toString("base64") });
    });

    test("records tag lifecycle revisions and rename alias cascades", async () => {
        const manager = await createManager();

        const alpha = await manager.add("alpha", "one", "u1", { type: "text" }, true, { actor: "u1" });
        await manager.edit(alpha, "two", { type: "text" }, true, { actor: "u1" });

        const alias = await manager.alias(
            null,
            await manager.fetch("alpha"),
            "",
            {
                name: "alias",
                owner: "u1"
            },
            {
                validateNew: true,
                checkExisting: true
            },
            {
                actor: "u1"
            }
        );

        expect(alias[1]).toBe(true);

        await manager.rename(await manager.fetch("alpha"), "beta", true, { actor: "u1" });

        const { items: betaRevisions } = await manager.audit({ name: "beta" }, { limit: 10 });
        expect(betaRevisions.map(revision => revision.operation)).toEqual(expect.arrayContaining(["create", "update"]));
        expect(betaRevisions.some(revision => revision.changed.includes("name"))).toBe(true);

        const { items: aliasRevisions } = await manager.audit({ name: "alias" }, { limit: 10 });
        expect(aliasRevisions.some(revision => revision.changed.includes("aliasName"))).toBe(true);

        await manager.revert("beta", null, "u1", {
            actor: "u1",
            mod: false
        });

        expect(await manager.fetch("beta")).toBeNull();
        expect(await manager.fetch("alpha")).toMatchObject({ body: "two" });
        expect(await manager.fetch("alias")).toMatchObject({ aliasName: "alpha" });
        expect((await manager.audit({ name: "alias" }, { limit: 1 })).items.at(0).changed).toContain("aliasName");

        await manager.delete(await manager.fetch("alpha"), true, { actor: "u1" });
        expect(await manager.fetch("alpha")).toBeNull();
        expect((await manager.audit({ name: "alpha" }, { limit: 1 })).items.at(0).operation).toBe("delete");
    });

    test("rejects cross-subject global revision IDs and missing subjects in getDetail", async () => {
        const manager = await createManager();

        await manager.add("alpha", "one", "u1", { type: "text" }, true, { actor: "u1" });
        await manager.add("beta", "two", "u1", { type: "text" }, true, { actor: "u1" });

        const betaRev = (await manager.audit({ name: "beta" }, { limit: 1 })).items.at(0);

        await expect(manager.auditDetail(betaRev.id, "alpha")).rejects.toThrow("Revision doesn't exist");
        await expect(manager.auditDetail(betaRev.id, "missing")).rejects.toThrow("Tag revision history doesn't exist");
        expect((await manager.auditDetail(betaRev.id, "beta")).after.name).toBe("beta");
        expect((await manager.auditDetail(betaRev.id)).after.name).toBe("beta");
    });

    test("reverts the latest eligible user edit once and lets mods restore arbitrary revisions", async () => {
        const manager = await createManager();

        const tag = await manager.add("alpha", "one", "u1", { type: "text" }, true, { actor: "u1" });
        await manager.edit(tag, "two", { type: "text" }, true, { actor: "u1" });

        const editRevision = (await manager.audit({ name: "alpha" }, { limit: 1 })).items.at(0);
        expect(editRevision.operation).toBe("update");

        const { tag: restored } = await manager.revert("alpha", null, "u1", {
            actor: "u1",
            mod: false
        });

        expect(restored.body).toBe("one");
        expect((await manager.fetch("alpha")).body).toBe("one");
        await expect(
            manager.revert("alpha", null, "u1", {
                actor: "u1",
                mod: false
            })
        ).rejects.toThrow("already been reverted");

        await manager.edit(await manager.fetch("alpha"), "three", { type: "text" }, true, { actor: "mod" });
        await manager.revert("alpha", editRevision.id, "mod", {
            actor: "mod",
            mod: true
        });

        expect((await manager.fetch("alpha")).body).toBe("two");

        await expect(
            manager.revert("alpha", editRevision.id, "mod", {
                actor: "mod",
                mod: true
            })
        ).rejects.toThrow("already in the requested state");
    });

    test("does not record revisions and disallows revert when enableAuditLog is false", async () => {
        const liveRuntime = await createRuntime({
                loadVMs: false,
                config: {
                    features: { auditLog: false }
                }
            }),
            manager = liveRuntime.client.tagManager;

        try {
            await manager.add("disabled_rev", "one", "u1", { type: "text" });
            expect(await manager.revisions.findSubject("disabled_rev")).toBeNull();
            expect((await manager.audit({ name: "disabled_rev" })).items).toHaveLength(0);

            await expect(manager.revert("disabled_rev", 1, "u1")).rejects.toThrow("Tag revisions are disabled");
        } finally {
            await cleanupRuntime(liveRuntime);
        }
    });

    test("records baseline on mutating an unversioned tag and supports revert across edit, delete, chown, and rename", async () => {
        const manager = await createManager();

        await manager.tag_db.quotaCreate("u1");
        const original = new Tag({ name: "unv", body: "initial body", owner: "u1" });
        await manager.tag_db.add(original);
        await manager.tag_db.quotaSet(original.owner, original.getSize(), 1);

        await manager.edit(await manager.fetch("unv"), "edited body", {}, true, { actor: "u1" });

        const { items: editRevs } = await manager.audit({ name: "unv" });
        expect(editRevs.map(r => r.operation)).toEqual(["update", "import"]);
        expect(editRevs.find(r => r.operation === "import").actor).toBe("none");
        expect(editRevs.find(r => r.operation === "update").actor).toBe("u1");

        await manager.revert("unv", null, "u1", { actor: "u1" });
        expect((await manager.fetch("unv")).body).toBe("initial body");

        await manager.tag_db.quotaCreate("u2");
        await manager.chown(await manager.fetch("unv"), "u2", true, { actor: "u1" });
        await manager.revert("unv", null, "u1", { actor: "u1" });
        expect((await manager.fetch("unv")).owner).toBe("u1");

        await manager.rename(await manager.fetch("unv"), "unv_renamed", true, { actor: "u1" });
        await manager.revert("unv_renamed", null, "u1", { actor: "u1" });
        expect(await manager.fetch("unv")).not.toBeNull();
        expect(await manager.fetch("unv_renamed")).toBeNull();

        await manager.rename(await manager.fetch("unv"), "unv_renamed2", true, { actor: "u1" });
        await manager.revert("unv", null, "u1", { actor: "u1" });
        expect(await manager.fetch("unv")).not.toBeNull();
        expect(await manager.fetch("unv_renamed2")).toBeNull();

        await manager.delete(await manager.fetch("unv"), true, { actor: "u1" });
        expect(await manager.fetch("unv")).toBeNull();
        await manager.revert("unv", null, "u1", { actor: "u1" });
        expect(await manager.fetch("unv")).not.toBeNull();

        await manager.tag_db.quotaCreate("u_noop");
        const noopTag = new Tag({ name: "unv_noop", body: "same", owner: "u_noop" });
        await manager.tag_db.add(noopTag);
        const storedNoop = await manager.fetch("unv_noop");
        expect(
            await manager.revisions.recordUpdate(storedNoop, storedNoop, manager.tag_db, { actor: "u_noop" })
        ).toBeNull();
        expect((await manager.audit({ name: "unv_noop" })).items).toHaveLength(0);
    });
});
