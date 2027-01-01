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
let userMsg;
let adminMsg;
let ownerMsg;

async function run(args, msg = adminMsg) {
    return await renderCommandContent(runtime, command, args, {
        msg,
        handler: runtime.client.commandHandler
    });
}

async function renderPage(args) {
    return await renderCommandReply(runtime, command, args, { msg: adminMsg, handler: runtime.client.commandHandler });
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

    ownerMsg = createCommandMessage("%tag", {
        author: {
            id: "owner-id",
            username: "owner"
        }
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag audit command", () => {
    test("exposes command usage through the standard help arguments", async () => {
        const help = await renderPage("audit help");
        const usage = await renderPage("audit -h");

        expect(help.embeds[0].fields[0].value).toContain("View recent tag revisions");
        expect(usage.embeds[0].fields[1].value).toContain("[tag_name] [revision_id] [--options]");
    });

    test("shows full audit log across all tags when called with no arguments", async () => {
        expect(await run("add alpha one", userMsg)).toContain("Created tag **alpha**");
        expect(await run("add beta two", userMsg)).toContain("Created tag **beta**");

        const audit = await renderPage("audit");
        expect(audit.content).toContain("Tag audit page **1**");
        expect(audit.embeds[0].description).toContain("alpha");
        expect(audit.embeds[0].description).toContain("beta");
    });

    test("numbers revisions per-tag for a specific tag and globally for global audit", async () => {
        expect(await run("add alpha first", userMsg)).toContain("Created tag **alpha**");
        expect(await run("add beta second", userMsg)).toContain("Created tag **beta**");
        expect(await run("edit alpha third", userMsg)).toContain("Edited tag **alpha**");
        expect(await run("edit beta fourth", userMsg)).toContain("Edited tag **beta**");

        const alphaAudit = await renderPage("audit alpha");
        expect(alphaAudit.embeds[0].description).toContain("#2 **update** alpha");
        expect(alphaAudit.embeds[0].description).toContain("#1 **create** alpha");

        const betaAudit = await renderPage("audit beta");
        expect(betaAudit.embeds[0].description).toContain("#2 **update** beta");
        expect(betaAudit.embeds[0].description).toContain("#1 **create** beta");

        const globalAudit = await renderPage("audit");
        expect(globalAudit.embeds[0].description).toContain("#4 **update** beta");
        expect(globalAudit.embeds[0].description).toContain("#3 **update** alpha");
        expect(globalAudit.embeds[0].description).toContain("#2 **create** beta");
        expect(globalAudit.embeds[0].description).toContain("#1 **create** alpha");

        const alphaDetail = await renderPage("audit alpha 1");
        expect(alphaDetail.content).toContain("Revision **#1** for **alpha**");
        expect(alphaDetail.embeds[0].title).toBeUndefined();
        expect(alphaDetail.embeds[0].description).toContain("Version: `new`");
        expect(alphaDetail.embeds[0].description).toContain("name-user-1 (`user-1`)");

        const globalDetail = await renderPage("audit 3");
        expect(globalDetail.content).toContain("Revision **#3** for **alpha**");
        expect(globalDetail.embeds[0].title).toBeUndefined();
    });

    test("shows compact audit entries and revision details", async () => {
        expect(await run("add alpha one", userMsg)).toContain("Created tag **alpha**");
        expect(await run("edit alpha two", userMsg)).toContain("Edited tag **alpha**");

        const audit = await renderPage("audit alpha --limit 5");
        expect(audit.content).toContain("Tag audit page **1**");
        expect(audit.embeds).toHaveLength(1);
        expect(audit.embeds[0].description).toContain("**update** alpha");
        expect(audit.embeds[0].description).toContain("user-1");

        const revisionId = Number(audit.embeds[0].description.match(/#(\d+)/)[1]),
            detail = await renderPage(`audit alpha ${revisionId}`);

        expect(detail.content).toContain(`Revision **#${revisionId}**`);
        expect(detail.embeds).toHaveLength(1);
        expect(detail.embeds[0].description).toContain("Operation:");
        expect(detail.embeds[0].fields[0].name).toBe("body");
    });

    test("inspects a revision directly by id without tag name", async () => {
        expect(await run("add alpha one", userMsg)).toContain("Created tag **alpha**");
        const audit = await renderPage("audit alpha");
        const revisionId = Number(audit.embeds[0].description.match(/#(\d+)/)[1]);

        const detail = await renderPage(`audit ${revisionId}`);
        expect(detail.content).toContain(`Revision **#${revisionId}**`);
        expect(detail.embeds[0].title).toBeUndefined();
    });

    test("handles empty audit pages", async () => {
        expect(await run("audit missing --limit 5")).toContain("Found **no** tag revisions");
    });

    test("returns a warning instead of throwing on invalid date filters", async () => {
        expect(await run("audit --from not-a-date")).toContain(":warning:");
        expect(await run('audit --from ""')).toContain("Supply a date");
    });

    test("only lets the owner clear tag audit history", async () => {
        await run("add alpha one", userMsg);

        expect(await run("audit_clear")).toContain("Only the bot owner");
        expect(await run("audit-clear", ownerMsg)).toContain("Cleared **1** tag audit revision");
        expect(await run("audit alpha --limit 5")).toContain("Found **no** tag revisions");
    });

    test("resets autoincrement sequence when full audit_clear is called", async () => {
        expect(await run("add alpha one", userMsg)).toContain("Created tag **alpha**");
        expect(await run("audit-clear", ownerMsg)).toContain("Cleared **1** tag audit revision");

        expect(await run("add beta test", userMsg)).toContain("Created tag **beta**");
        const audit = await renderPage("audit beta");
        const revisionId = Number(audit.embeds[0].description.match(/#(\d+)/)[1]);
        expect(revisionId).toBe(1);
    });

    test("clears a tag by revision range and date scope", async () => {
        await run("add alpha one", userMsg);
        await run("edit alpha two", userMsg);

        const audit = await renderPage("audit alpha --limit 5"),
            ids = audit.embeds[0].description.match(/#(\d+)/g).map(value => Number(value.slice(1)));

        expect(await run(`audit_clear alpha ${ids[0]} ${ids[1]}`, ownerMsg)).toContain(
            "Cleared **2** tag audit revisions"
        );
        expect(await run("audit alpha --limit 5")).toContain("Found **no** tag revisions");

        await run("add beta one", userMsg);
        expect(await run('audit_clear beta --from "2000-01-01" --to "2100-01-01"', ownerMsg)).toContain(
            "Cleared **1** tag audit revision"
        );
        expect(await run("audit beta --limit 5")).toContain("Found **no** tag revisions");
    });

    test("does not register audit, audit_clear, or revert subcommands when enableAuditLog is false", async () => {
        const disabledRuntime = await createCommandRuntime({
                loadHandlers: true,
                config: {
                    features: { auditLog: false }
                }
            }),
            disabledCmd = getCommand(disabledRuntime, "tag");

        try {
            const subcmds = disabledCmd.getSubcmds().map(cmd => cmd.name);
            expect(subcmds).not.toContain("audit");
            expect(subcmds).not.toContain("audit_clear");
            expect(subcmds).not.toContain("revert");
            expect(disabledCmd.getSubcmd("audit")).toBeNull();
            expect(disabledCmd.getSubcmd("audit_clear")).toBeNull();
            expect(disabledCmd.getSubcmd("revert")).toBeNull();
        } finally {
            await cleanupRuntime(disabledRuntime);
        }
    });

    test("formats global audit page with proper user formatting", async () => {
        expect(await run("add alpha one", userMsg)).toContain("Created tag **alpha**");
        const audit = await renderPage("audit");

        expect(audit.embeds[0].description).toContain("name-user-1 (`user-1`)");
    });

    test("formats --all export cleanly as file when exceeding limits with discord=false", async () => {
        expect(await run("add alpha one", userMsg)).toContain("Created tag **alpha**");

        const dumpRes = await renderPage("audit --all");
        expect(dumpRes.content).toContain("Tag audit:");
        expect(dumpRes.embeds).toHaveLength(1);

        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 10 });
        const fileRes = await renderPage("audit --all");
        expect(fileRes.content).toContain("Tag audit:");
        expect(fileRes.files).toHaveLength(1);
        expect(fileRes.files[0].name).toBe("tag_audit.txt");

        const fileContent = fileRes.files[0].attachment.toString();
        expect(fileContent).toContain("#1 create alpha - name-user-1 (user-1)");
        expect(fileContent).not.toContain("**");
        expect(fileContent).not.toContain("`");
    });

    test("hides import baselines in global view, shows them in individual view and omits Page from footer", async () => {
        const tagManager = runtime.client.tagManager;
        const Tag = (await import("../../../src/structures/tag/Tag.js")).default;

        await tagManager.tag_db.quotaCreate("user-1");
        const legacy = new Tag({ name: "legacy", body: "initial", owner: "user-1" });
        await tagManager.tag_db.add(legacy);
        await tagManager.tag_db.quotaSet(legacy.owner, legacy.getSize(), 1);

        expect(await run("edit legacy updated", userMsg)).toContain("Edited tag **legacy**");

        const globalAudit = await renderPage("audit");
        expect(globalAudit.embeds[0].description).toContain("**update** legacy");
        expect(globalAudit.embeds[0].description).not.toContain("**import**");
        expect(globalAudit.embeds[0].footer.text).toBe("1 revision");

        const byOp = await renderPage("audit --op import");
        expect(byOp.embeds[0].description).toContain("**import** legacy");
        expect(byOp.embeds[0].footer.text).toBe("1 revision");

        const byActorNone = await renderPage("audit --actor none");
        expect(byActorNone.embeds[0].description).toContain("**import** legacy");

        const individualAudit = await renderPage("audit legacy");
        expect(individualAudit.embeds[0].description).toContain("#2 **update** legacy");
        expect(individualAudit.embeds[0].description).toContain("#1 **import** legacy - <t:");
        expect(individualAudit.embeds[0].footer.text).toBe("2 revisions");

        const importDetail = await renderPage("audit legacy 1");
        expect(importDetail.embeds[0].description).toContain("Operation: `import`");
        expect(importDetail.embeds[0].description).toContain("Actor: `none`");
    });
});
