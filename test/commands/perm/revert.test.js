import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addAdmin,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";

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

        await run("remove moderators alice");

        const membershipRevision = (
            await runtime.client.permManager.audit({
                subject: "alice-id/moderators"
            })
        ).items.find(revision => revision.operation === "create").id;

        expect((await runtime.client.permManager.revisions.fetchRevision(membershipRevision)).snapshot).toEqual({
            user: "alice-id",
            group: "moderators"
        });

        expect(await run(`revert membership alice-id/moderators ${membershipRevision}`)).toContain(
            "Reverted permission subject"
        );
        expect(await runtime.client.permManager.isInGroup("moderators", "alice-id")).toBeTruthy();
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
        await run("remove moderators alice");
        expect(await runtime.client.permManager.isInGroup("moderators", "alice-id")).toBeFalsy();

        // Omit revision ID and use username 'alice' instead of 'alice-id'
        const revertUserRes = await run("revert membership alice/moderators");
        expect(revertUserRes).toContain("Reverted permission subject");
        expect(await runtime.client.permManager.isInGroup("moderators", "alice-id")).toBeTruthy();

        expect(await run("revert membership alice/")).toContain("Membership must use the form");
        expect(await run("revert membership /moderators")).toContain("Membership must use the form");
    });

    test("disallows permission revert when enableAuditLog is false", async () => {
        runtime.client.config.enableAuditLog = false;

        await expect(
            runtime.client.permManager.revert({ target: "group", name: "moderators" }, 1, "admin-user")
        ).rejects.toThrow("Permission revisions are disabled");
    });
});
