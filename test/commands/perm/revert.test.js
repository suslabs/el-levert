import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addAdmin,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";

import PermissionRevisionTargets from "../../../src/managers/database/revision/PermissionRevisionTargets.js";

let runtime;
let command;
let adminMsg;

async function run(args) {
    return await renderCommandContent(runtime, command, args, {
        msg: adminMsg
    });
}

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true
    });
    command = getCommand(runtime, "perm");

    await addAdmin(runtime);

    adminMsg = createCommandMessage("%perm", {
        author: {
            id: "admin-user",
            username: "admin"
        }
    });
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
}, 30000);

describe("permission revert command", () => {
    test("restores a group and a membership from their revision history", async () => {
        await run("add_group moderators 5");
        await run("add moderators alice");

        const audit = await renderCommandReply(runtime, command, "audit moderators --limit 10", { msg: adminMsg });
        const [embed] = audit.embeds;
        const createRevision = embed.description.match(/#(\d+) \*\*create\*\* moderators/)[1];

        await run("update_group moderators helpers 6");

        expect(await run(`revert group helpers ${createRevision}`)).toContain("Reverted permission subject");
        expect(await runtime.client.permManager.fetchGroup("moderators")).toMatchObject({ level: 5 });
        expect(await runtime.client.permManager.fetchGroup("helpers")).toBeNull();

        await run("remove moderators alice --skip");

        const subject = { target: PermissionRevisionTargets.user, user: "alice-id", group: "moderators" };
        const history = await runtime.client.permManager.audit({ subject });
        const membershipRevision = history.items.find(revision => revision.operation === "create").subjectIndex;

        expect(
            (
                await runtime.client.permManager.revisions.fetchRevisionByIndex(
                    await runtime.client.permManager.revisions.findSubject(subject),
                    membershipRevision
                )
            ).snapshot
        ).toEqual({
            user: "alice-id",
            group: "moderators"
        });

        expect(await run(`revert membership alice-id/moderators ${membershipRevision}`)).toContain(
            "Reverted permission subject"
        );
        expect(await runtime.client.permManager.isInGroup("moderators", "alice-id")).toBeTruthy();
        const reverted = await runtime.client.permManager.audit({ subject });
        expect(reverted.items[0]).toMatchObject({
            operation: "revert",
            actor: "admin-user",
            revertOf: history.items.find(revision => revision.operation === "create").id,
            restores: history.items.find(revision => revision.operation === "create").id
        });
        expect(await run(`revert membership alice-id/moderators ${membershipRevision}`)).toContain(
            "already in the requested state"
        );
    });

    test("reverts latest action when revision ID is omitted and resolves username to ID", async () => {
        await run("add_group moderators 5");
        await run("add moderators alice");

        await run("update_group moderators helpers 6");
        expect(await runtime.client.permManager.fetchGroup("helpers")).toMatchObject({ level: 6 });

        // Omit revision ID to undo the rename/update
        const revertGroupRes = await run("revert group helpers");
        expect(revertGroupRes).toContain("Reverted permission subject");
        expect(await runtime.client.permManager.fetchGroup("moderators")).toMatchObject({ level: 5 });
        expect(await runtime.client.permManager.fetchGroup("helpers")).toBeNull();

        // Remove alice from moderators
        await run("remove moderators alice --skip");
        expect(await runtime.client.permManager.isInGroup("moderators", "alice-id")).toBeFalsy();

        // Omit revision ID and use username 'alice' instead of 'alice-id'
        const revertUserRes = await run("revert membership alice/moderators");
        expect(revertUserRes).toContain("Reverted permission subject");
        expect(await runtime.client.permManager.isInGroup("moderators", "alice-id")).toBeTruthy();

        expect(await run("revert membership alice/")).toContain("Membership must use the form");
        expect(await run("revert membership /moderators")).toContain("Membership must use the form");
    });

    test("disallows permission revert when enableAuditLog is false", async () => {
        runtime.client.config.features.auditLog = false;

        const subject = { target: PermissionRevisionTargets.group, name: "moderators" };
        await expect(runtime.client.permManager.revert(subject, 1, { actor: "admin-user" })).rejects.toThrow(
            "Permission revisions are disabled"
        );
    });

    test("enforces owner protection, tier hierarchy, self-administration, and mention normalization on revert", async () => {
        const permManager = runtime.client.permManager;
        const bosses = await permManager.addGroup("bosses", 9, true);
        await permManager.add(bosses, "bob-id", true);
        await permManager.remove(bosses, "bob-id", true);

        const mods = await permManager.addGroup("mods", 5, true);
        await permManager.add(mods, "admin-user", true);
        await permManager.remove(mods, "admin-user", true);

        const promoted = await permManager.addGroup("escalated", 5, true);
        await permManager.updateGroup(promoted, null, 9, true);
        await permManager.updateGroup(promoted, null, 4, true);

        expect(await run("revert group owner")).toContain("same as the owner group's");
        expect(await run("revert group bosses")).toContain("higher than or equal to your own");
        expect(await run("revert membership bob/bosses")).toContain("higher than or equal to your own");

        const subject = { target: PermissionRevisionTargets.group, name: "escalated" };
        const history = await permManager.audit({ subject });
        const highRev = history.items.find(rev => rev.subjectIndex === 2).id;
        expect((await permManager.revisions.fetchRevision(highRev)).snapshot.level).toBe(9);
        expect(await run(`revert group escalated ${highRev}`)).toContain("higher than or equal to your own");

        expect(await run("revert group admins")).toContain("higher than or equal to your own");

        permManager.setManagePolicy({ allowSameLevel: true });
        expect(await run("revert group admins")).toContain("Can't revert a group you are a part of.");

        expect(await run("revert membership 0/mods")).toContain("Could not identify `0`");
        expect(await run("revert membership <@!123456789012345678>/mods")).toContain("doesn't exist");

        const snowflakeAdminMsg = createCommandMessage("%perm", {
            author: {
                id: "123456789012345678",
                username: "snowflake-admin"
            }
        });
        await permManager.add(await permManager.fetchGroup("admins"), "123456789012345678", true);
        await permManager.add(mods, "123456789012345678", true);
        await permManager.remove(mods, "123456789012345678", true);

        const mentionSelfRes = await renderCommandContent(
            runtime,
            command,
            "revert membership <@!123456789012345678>/mods",
            {
                msg: snowflakeAdminMsg
            }
        );
        expect(mentionSelfRes).toContain("Can't revert your own membership.");

        permManager.setManagePolicy({ allowSameLevel: true, allowSelf: true });
        expect(
            await renderCommandContent(runtime, command, "revert membership <@!123456789012345678>/mods", {
                msg: snowflakeAdminMsg
            })
        ).toContain("Reverted permission subject");
        expect(await permManager.isInGroup("mods", "123456789012345678")).toBeTruthy();

        const coAdmins = await permManager.addGroup("co_admins", 8, true);
        await permManager.updateGroup(coAdmins, "peer_admins", 7, true);
        expect(await run("revert group peer_admins")).toContain("Reverted permission subject");
        expect(await permManager.fetchGroup("co_admins")).toMatchObject({ level: 8 });
    });

    test("reverts deleted group and cascade-deleted memberships atomically via range with confirmation", async () => {
        const permManager = runtime.client.permManager;
        const handler = runtime.client.interactionHandler;

        await run("add_group helpers 4");
        await run("add helpers alice");

        const beforeDelete = (await permManager.audit({}, { limit: 20 })).items;
        const maxBefore = Math.max(0, ...beforeDelete.map(rev => rev.id));

        await run("remove_group helpers");
        expect(await permManager.fetchGroup("helpers")).toBeNull();

        const afterDelete = (await permManager.audit({}, { limit: 20 })).items
            .filter(rev => rev.id > maxBefore)
            .sort((a, b) => a.id - b.id);
        const startId = afterDelete[0].id;
        const endId = afterDelete[afterDelete.length - 1].id;

        const adminCtx = createInteractionCommandContext(runtime, "perm", {
            author: { id: "admin-user", username: "admin" }
        });

        const prompt = await adminCtx.send(`revert ${startId}-${endId}`);
        expect(await permManager.fetchGroup("helpers")).toBeNull();

        const cancel = adminCtx.click(prompt, getButton(prompt, "cancel"));
        await handler.execute(cancel);
        expect((await cancel.fetchReply()).content).toContain("Cancelled");
        expect(await permManager.fetchGroup("helpers")).toBeNull();

        const prompt2 = await adminCtx.send(`revert ${startId}-${endId}`);
        const confirm = adminCtx.click(prompt2, getButton(prompt2, "confirm"));
        await handler.execute(confirm);

        expect((await confirm.fetchReply()).content).toContain("Reverted **2** permission changes");
        expect(await permManager.fetchGroup("helpers")).toMatchObject({ level: 4 });
        expect(await permManager.isInGroup("helpers", "alice-id")).toBeTruthy();
    });

    test("supports single global ID, multi-subject revert, permission checks, and stale confirmations", async () => {
        const permManager = runtime.client.permManager;
        const handler = runtime.client.interactionHandler;

        await run("add_group mods 5");
        await run("add_group helpers 3");
        await run("update_group mods unchanged 6");
        await run("update_group helpers unchanged 4");

        const revs = (await permManager.audit({}, { limit: 20 })).items;
        const helpersUpdate = revs.find(
            rev =>
                rev.target === PermissionRevisionTargets.group &&
                rev.key.name === "helpers" &&
                rev.operation === "update"
        ).id;

        expect(await run(`revert ${helpersUpdate}`)).toContain("Reverted permission subject");
        expect(await permManager.fetchGroup("helpers")).toMatchObject({ level: 3 });

        await run("update_group helpers unchanged 4");

        const adminCtx = createInteractionCommandContext(runtime, "perm", {
            author: { id: "admin-user", username: "admin" }
        });

        const stalePrompt = await adminCtx.send("revert group mods helpers");
        await run("update_group mods unchanged 7");

        const staleClick = adminCtx.click(stalePrompt, getButton(stalePrompt, "confirm"));
        await handler.execute(staleClick);
        expect((await staleClick.fetchReply()).content).toContain("changed");
        expect(await permManager.fetchGroup("mods")).toMatchObject({ level: 7 });

        expect(await run("revert group mods helpers --skip")).toContain("Reverted **2** permission changes");
        expect(await permManager.fetchGroup("mods")).toMatchObject({ level: 6 });
        expect(await permManager.fetchGroup("helpers")).toMatchObject({ level: 3 });

        const bosses = await permManager.addGroup("bosses", 9, true);
        await permManager.updateGroup(bosses, null, 4, true);
        expect(await run("revert group helpers bosses --skip")).toContain("higher than or equal to your own");
        expect(await permManager.fetchGroup("helpers")).toMatchObject({ level: 3 });
    });
});
