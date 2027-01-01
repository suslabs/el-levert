import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addAdmin,
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";

let runtime;
let command;
let userMsg;
let adminMsg;

async function run(args, msg = userMsg) {
    return await renderCommandContent(runtime, command, args, {
        msg
    });
}

async function addUnversionedTag(name, body) {
    const { config, tagManager } = runtime.client;
    config.features.auditLog = false;

    try {
        await addTag(runtime, name, body, userMsg.author.id);
    } finally {
        config.features.auditLog = true;
    }

    expect(await tagManager.revisions.findSubject(name)).toBeNull();
}

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true
    });

    command = getCommand(runtime, "tag");

    await addAdmin(runtime);

    userMsg = createCommandMessage("%tag", {
        author: {
            id: "user-1",
            username: "alex"
        }
    });

    adminMsg = createCommandMessage("%tag", {
        author: {
            id: "admin-user",
            username: "admin"
        }
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag revert command", () => {
    test("exposes command usage through the standard help arguments", async () => {
        const help = await renderCommandReply(runtime, command, "revert -h", { msg: userMsg });
        const usage = await run("revert");

        expect(help.embeds[0].fields[0].value).toContain("Restores tags to previous revisions");
        expect(usage).toContain("<name> [revision_id]");
    });

    test("lets users revert their latest edit once", async () => {
        expect(await run("add alpha one")).toContain("Created tag **alpha**");
        expect(await run("edit alpha two")).toContain("Edited tag **alpha**");
        expect(await run("revert alpha")).toContain("Reverted tag **alpha** to revision **#1**");

        const tag = await runtime.client.tagManager.fetch("alpha");
        expect(tag.body).toBe("one");
        expect(await run("revert alpha")).toContain("already been reverted");
    });

    test("reverts a rename back to old name with proper message", async () => {
        expect(await run("add alpha one")).toContain("Created tag **alpha**");
        expect(await run("rename alpha beta")).toContain("Renamed tag **alpha** to **beta**");
        const revRes = await run("revert beta");
        expect(revRes).toContain("Reverted tag **beta** to **alpha**");

        expect(await runtime.client.tagManager.fetch("alpha")).not.toBeNull();
        expect(await runtime.client.tagManager.fetch("beta")).toBeNull();
    });

    test("reverts a rename back to old name when reverting via old name", async () => {
        expect(await run("add alpha one")).toContain("Created tag **alpha**");
        expect(await run("rename alpha beta")).toContain("Renamed tag **alpha** to **beta**");
        const revRes = await run("revert alpha");
        expect(revRes).toContain("Reverted tag **beta** to **alpha**");

        expect(await runtime.client.tagManager.fetch("alpha")).not.toBeNull();
        expect(await runtime.client.tagManager.fetch("beta")).toBeNull();
    });

    test("blocks reverting rename if old name is already taken", async () => {
        expect(await run("add alpha one")).toContain("Created tag **alpha**");
        expect(await run("rename alpha beta")).toContain("Renamed tag **alpha** to **beta**");
        expect(await run("add alpha new_tag")).toContain("Created tag **alpha**");

        const revRes = await run("revert beta");
        expect(revRes).toContain("already exists");
    });

    test("prevents users from reverting actions taken upon their tags by others", async () => {
        expect(await run("add alpha one")).toContain("Created tag **alpha**");
        expect(await run("edit alpha admin_edit", adminMsg)).toContain("Edited tag **alpha**");

        const revRes = await run("revert alpha", userMsg);
        expect(revRes).toContain("You can only revert your own actions");
    });

    test("lets mods restore a specific revision", async () => {
        expect(await run("add alpha one")).toContain("Created tag **alpha**");
        expect(await run("edit alpha two")).toContain("Edited tag **alpha**");

        const audit = await renderCommandReply(runtime, command, "audit alpha", { msg: adminMsg });
        const [embed] = audit.embeds;
        const revisionId = Number(embed.description.match(/#(\d+)/)[1]);

        expect(await run("edit alpha three")).toContain("Edited tag **alpha**");
        expect(await run(`revert alpha ${revisionId}`, adminMsg)).toContain("Reverted tag **alpha**");

        const tag = await runtime.client.tagManager.fetch("alpha");
        expect(tag.body).toBe("two");
    });

    test("reverts a rename of an unversioned tag by new name and old name", async () => {
        await addUnversionedTag("unvold", "body");

        expect(await run("rename unvold unvnew")).toContain("Renamed tag **unvold** to **unvnew**");
        const revRes = await run("revert unvnew");
        expect(revRes).toContain("Reverted tag **unvnew** to **unvold**");

        expect(await runtime.client.tagManager.fetch("unvold")).not.toBeNull();
        expect(await runtime.client.tagManager.fetch("unvnew")).toBeNull();
    });

    test("reverts a rename of an unversioned tag when using old name", async () => {
        await addUnversionedTag("unvold2", "body");

        expect(await run("rename unvold2 unvnew2")).toContain("Renamed tag **unvold2** to **unvnew2**");
        const revRes = await run("revert unvold2");
        expect(revRes).toContain("Reverted tag **unvnew2** to **unvold2**");

        expect(await runtime.client.tagManager.fetch("unvold2")).not.toBeNull();
        expect(await runtime.client.tagManager.fetch("unvnew2")).toBeNull();
    });

    test("reverts an unversioned tag edit and delete", async () => {
        await addUnversionedTag("unvedit", "original");

        expect(await run("edit unvedit changed")).toContain("Edited tag **unvedit**");
        expect(await run("revert unvedit")).toContain("Reverted tag **unvedit**");

        const tag = await runtime.client.tagManager.fetch("unvedit");
        expect(tag.body).toBe("original");

        expect(await run("delete unvedit --skip")).toContain("Deleted tag **unvedit**");
        expect(await run("revert unvedit")).toContain("Reverted tag **unvedit**");
        expect(await runtime.client.tagManager.fetch("unvedit")).not.toBeNull();
    });

    test("supports single global ID, multi-ID, range, and multi-tag reverts with confirmation", async () => {
        const tagManager = runtime.client.tagManager;
        const handler = runtime.client.interactionHandler;

        await run("add alpha a1");
        await run("add beta b1");
        await run("edit alpha a2");
        await run("edit beta b2");

        const revs = (await tagManager.audit({}, { limit: 10 })).items.sort((a, b) => a.id - b.id);
        const alphaEdit = revs[2].id;
        const betaEdit = revs[3].id;

        expect(await run(`revert ${alphaEdit}`, userMsg)).toContain("Only moderators can revert by revision ID");
        expect(await run(`revert ${betaEdit}`, adminMsg)).toContain("Reverted tag **beta** to revision **#1**");
        expect((await tagManager.fetch("beta")).body).toBe("b1");

        await run("edit beta b3");
        const revs2 = (await tagManager.audit({}, { limit: 10 })).items.sort((a, b) => a.id - b.id);
        const betaEdit2 = revs2[revs2.length - 1].id;

        const adminCtx = createInteractionCommandContext(runtime, "tag", {
            author: { id: "admin-user", username: "admin" }
        });

        const prompt = await adminCtx.send(`revert ${alphaEdit} ${betaEdit2}`);
        expect((await tagManager.fetch("alpha")).body).toBe("a2");
        expect((await tagManager.fetch("beta")).body).toBe("b3");

        const cancel = adminCtx.click(prompt, getButton(prompt, "cancel"));
        await handler.execute(cancel);
        expect((await cancel.fetchReply()).content).toContain("Cancelled");
        expect((await tagManager.fetch("alpha")).body).toBe("a2");

        const prompt2 = await adminCtx.send(`revert ${betaEdit2}-${alphaEdit}`);
        const confirm = adminCtx.click(prompt2, getButton(prompt2, "confirm"));
        await handler.execute(confirm);
        expect((await confirm.fetchReply()).content).toContain("Reverted **2** tags");
        expect((await tagManager.fetch("alpha")).body).toBe("a1");
        expect((await tagManager.fetch("beta")).body).toBe("b1");

        expect(await run("revert 999999", adminMsg)).toContain("doesn't exist");
    });

    test("supports multi-tag revert for owners and rejects stale confirmations", async () => {
        const tagManager = runtime.client.tagManager;
        const handler = runtime.client.interactionHandler;

        await run("add first v1");
        await run("add second s1");
        await run("edit first v2");
        await run("edit second s2");

        const userCtx = createInteractionCommandContext(runtime, "tag", {
            author: { id: "user-1", username: "alex" }
        });

        const stalePrompt = await userCtx.send("revert first second");
        await run("edit first v3");

        const staleClick = userCtx.click(stalePrompt, getButton(stalePrompt, "confirm"));
        await handler.execute(staleClick);
        expect((await staleClick.fetchReply()).content).toContain("changed");
        expect((await tagManager.fetch("first")).body).toBe("v3");
        expect((await tagManager.fetch("second")).body).toBe("s2");

        expect(await run("revert first second --skip", userMsg)).toContain("Reverted **2** tags");
        expect((await tagManager.fetch("first")).body).toBe("v2");
        expect((await tagManager.fetch("second")).body).toBe("s1");
    });
});
