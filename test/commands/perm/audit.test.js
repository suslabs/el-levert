import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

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
let ownerMsg;

async function run(args, msg = adminMsg) {
    return await renderCommandContent(runtime, command, args, {
        msg
    });
}

async function renderPage(args) {
    return await renderCommandReply(runtime, command, args, { msg: adminMsg });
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

    ownerMsg = createCommandMessage("%perm", {
        author: {
            id: "owner-id",
            username: "owner"
        }
    });
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
}, 30000);

describe("permission audit command", () => {
    test("shows help, compact entries, and revision details", async () => {
        const help = await renderPage("audit help");
        expect(help.embeds[0].fields[0].value).toContain("View permission revisions");
        expect(await run("audit")).toContain("[subject] [revision_id]");

        await run("add_group moderators 5");

        const audit = await renderPage("audit moderators --limit 5"),
            revisionId = Number(audit.embeds[0].description.match(/#(\d+)/)[1]);

        expect(audit.embeds).toHaveLength(1);
        expect(audit.embeds[0].description).toContain("moderators");
        expect(audit.embeds[0].footer.text).toBe("1 revision");

        const detail = await renderPage(`audit moderators ${revisionId}`);
        expect(detail.content).toContain("Revision **#1** for **moderators**");
        expect(detail.embeds).toHaveLength(1);
        expect(detail.embeds[0].description).toContain("Operation:");
        expect(detail.embeds[0].fields[0].name).toBe("name");
    });

    test("only lets the owner clear permission audit history", async () => {
        await run("add_group moderators 5");

        expect(await run("audit_clear")).toContain("Only the bot owner");
        expect(await run("audit-clear", ownerMsg)).toContain("Cleared **3** permission audit revisions");
        expect(await run("audit moderators --limit 5")).toContain("Found **no** permission revisions");
    });

    test("clears one permission subject without clearing another", async () => {
        await run("add_group moderators 5");
        await run("add_group helpers 4");

        expect(await run("audit_clear moderators", ownerMsg)).toContain("Cleared **1** permission audit revision");
        expect(await run("audit moderators --limit 5")).toContain("Found **no** permission revisions");
        const otherAudit = await renderPage("audit helpers --limit 5");
        expect(otherAudit.embeds[0].description).toContain("helpers");
    });

    test("resolves username to user ID when auditing user membership", async () => {
        await run("add_group moderators 5");
        await run("add moderators alice");

        const audit = await renderPage("audit alice/moderators --limit 5");
        expect(audit.embeds).toHaveLength(1);
        expect(audit.embeds[0].description).toContain("alice-id in moderators");

        const users = runtime.client.client.users.cache;
        users.delete("owner-id");
        const ownerNamed = { ...users.get("alice-id"), id: "100000000000000099", username: "owner" };
        users.set(ownerNamed.id, ownerNamed);
        await runtime.client.permManager.add(
            await runtime.client.permManager.fetchGroup("moderators"),
            ownerNamed.id,
            true
        );

        const ownerAudit = await renderPage("audit owner/moderators --limit 5");
        expect(ownerAudit.embeds[0].description).toContain(`${ownerNamed.id} in moderators`);
    });

    test("uses the listed subject index, rejects foreign IDs and follows renamed memberships", async () => {
        await run("add_group mods 5");
        await run("add mods alice");
        const history = await runtime.client.permManager.audit({}, { all: true });
        const [membership, group] = history.items;

        const detail = await renderPage("audit alice/mods 1");
        expect(detail.content).toContain("Revision **#1** for **alice-id in mods**");
        expect(detail.embeds[0].description).toContain(`Global ID: \`#${membership.id}\``);
        expect(await run(`audit alice/mods ${group.id}`)).toContain("Revision doesn't exist");
        expect(await run(`audit alice/mods ${membership.id}`)).toContain("alice-id in mods");

        await run("update_group mods guides 6");
        expect(await run("audit alice/guides 1")).toContain("alice-id in mods");
        expect(await run("audit alice/mods 2")).toContain("alice-id in guides");

        const all = await renderPage("audit --target permission_user --all");
        expect(all.embeds[0].description).toContain("alice-id in guides");
        expect(all.embeds[0].description).not.toContain("**create** mods");
    });

    test("clears one exact membership and keeps both its group and its peers", async () => {
        await run("add_group mods 5");
        await run("add mods alice");
        await run("add mods bob");
        await run("remove mods alice --skip");

        expect(await run("audit_clear alice/mods 2", ownerMsg)).toContain("Cleared **1**");
        const page = await renderPage("audit alice/mods --all");
        expect(page.embeds[0].description).toContain("#1 **create** alice-id in mods");
        expect(page.embeds[0].description).not.toContain("delete");
        expect(await run("audit_clear alice/mods", ownerMsg)).toContain("Cleared **1**");
        expect(await run("audit_clear alice/mods", ownerMsg)).toContain("Cleared **0**");
        expect(await run("audit_clear missing", ownerMsg)).toContain("Cleared **0**");
        expect(await run("audit bob/mods 1")).toContain("bob-id in mods");
        expect(await run("audit mods 1")).toContain("for **mods**");
    });

    test("uses IDs and mentions directly for a departed account", async () => {
        const manager = runtime.client.permManager;
        const group = await manager.addGroup("mods", 5, true);
        const id = "123456789012345678";
        await manager.add(group, id, true);
        await manager.remove(group, id, true);

        const lookup = vi.spyOn(runtime.client.userManager, "search");
        expect(await run(`audit <@!${id}>/mods 2`)).toContain(`${id} in mods`);
        expect(await run(`audit_clear <@${id}>/mods`, ownerMsg)).toContain("Cleared **2**");
        expect(await run(`audit ${id}/mods`)).toContain("Found **no**");
        expect(lookup).not.toHaveBeenCalled();
    });

    test("rejects malformed or unresolved scopes before clearing any history", async () => {
        await run("add_group mods 5");
        await run("add mods alice");
        const manager = runtime.client.permManager;
        const history = await manager.audit({}, { all: true });
        const clear = vi.spyOn(manager, "clearAudit");
        const lookup = vi.spyOn(runtime.client.userManager, "search");

        expect(await run("audit_clear alice/mods")).toContain("Only the bot owner");
        for (const scope of [
            '""',
            "--",
            "/mods",
            "alice/",
            "alice/mods/extra",
            "mods 1 2 3",
            "mods 1 --to yesterday",
            "--from",
            '--to ""',
            "--from invalid",
            "<@&123456789012345678>/mods"
        ]) {
            expect(await run(`audit_clear ${scope}`, ownerMsg)).not.toContain("Cleared");
        }
        expect(lookup).not.toHaveBeenCalled();

        expect(await run("audit_clear missing_user/mods", ownerMsg)).toContain("Could not identify");
        expect(await run("audit_clear ali/mods", ownerMsg)).toContain("Could not identify");
        const users = runtime.client.client.users.cache;
        users.set("another-id", { ...users.get("alice-id"), id: "another-id", username: "Alice" });
        expect(await run("audit_clear alice/mods", ownerMsg)).toContain("Could not identify");
        expect(await run("revert membership alice/mods")).toContain("Could not identify");
        expect(await run("audit alice/mods")).toContain("Could not identify");
        lookup.mockRejectedValueOnce(new TypeError("Lookup failed"));
        await expect(run("audit_clear alice/mods", ownerMsg)).rejects.toThrow("Lookup failed");
        expect(clear).not.toHaveBeenCalled();
        const after = await manager.audit({}, { all: true });
        expect(after.items.map(row => row.getData())).toEqual(history.items.map(row => row.getData()));
    });

    test("does not register audit, audit_clear, or revert subcommands when enableAuditLog is false", async () => {
        const disabledRuntime = await createCommandRuntime({
                loadHandlers: true,
                config: {
                    features: { auditLog: false }
                }
            }),
            disabledCmd = getCommand(disabledRuntime, "perm");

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
});
