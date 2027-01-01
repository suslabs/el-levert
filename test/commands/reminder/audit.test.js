import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    addAdmin,
    cleanupRuntime,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordUser, defaultReplyValue } from "../../helpers/discordStubs.js";

let runtime, ctx, manager, dm;
const user = "100000000000000021";

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    manager = runtime.client.reminderManager;
    dm = vi.fn(data => defaultReplyValue(data));
    ctx = createInteractionCommandContext(runtime, "r", { author: createDiscordUser({ id: user, send: dm }) });
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder audit", () => {
    test("checks ordinary levels, hides disabled audit and keeps administrative results private", async () => {
        const query = vi.spyOn(manager, "audit");
        expect((await ctx.send("audit")).content).toContain("Access denied");
        expect((await ctx.send("")).content).not.toContain("audit");
        expect(query).not.toHaveBeenCalled();

        await addAdmin(runtime, user);
        expect((await ctx.send("audit")).content).toContain("DM");
        expect(dm.mock.calls[0][0].content).toContain("no");
        await ctx.send('add 1h "secret text"');
        const result = await ctx.send("audit 1");
        expect(result.content).not.toContain("secret");
        expect(JSON.stringify(dm.mock.calls.at(-1))).toContain("secret text");
        const logError = vi.spyOn(runtime.client.logger, "error");
        dm.mockRejectedValueOnce(new TypeError("secret"));
        expect((await ctx.send("audit 1")).content).toContain("privately");
        expect(logError).toHaveBeenCalledWith(
            "Could not deliver reminder audit:",
            expect.objectContaining({ message: "secret" })
        );
        runtime.client.config.features.auditLog = false;
        await runtime.client.commandManager.reloadCommands();
        expect(getCommand(runtime, "r").getSubcmd("audit")).toBeNull();
    });

    test("combines strict filters, rejects malformed input before querying and scopes exports", async () => {
        await addAdmin(runtime, user);
        await ctx.send('add 1h "private"');
        await ctx.send("remove 1");
        runtime.client.config.reminders.restoreLimit = 0;
        const query = vi.spyOn(manager, "audit");

        for (const input of [
            "1,2",
            "1 foo",
            "1 --page 2",
            "--op bad",
            "--reminder 1",
            "--owner abc",
            "--all --limit 2",
            "--from yesterday --to 2020-01-01",
            '--from "today extra"',
            "--op delete --operation add",
            "--user " + user + "x",
            "--unknown"
        ]) {
            await ctx.send("audit " + input);
        }

        expect(query).not.toHaveBeenCalled();
        expect(dm).not.toHaveBeenCalled();
        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 1 });
        await ctx.send(`audit --owner <@${user}> --actor ${user} --operation delete --all`);
        const file = dm.mock.calls[0][0].files[0];
        expect(file.name).toBe("reminder_audit.txt");
        expect(file.attachment.toString()).toContain("delete");
        expect(file.attachment.toString()).not.toMatch(/\bcreate\b|private/);
        expect(query).toHaveBeenCalledTimes(1);

        await ctx.send("audit --owner me --actor SELF --all");
        expect(query.mock.calls.at(-1)[0]).toMatchObject({ actor: user, owner: user, hidden: ["import"] });

        await ctx.send("audit --actor none --all");
        expect(query.mock.calls.at(-1)[0]).toMatchObject({ actor: "none" });
        expect(query.mock.calls.at(-1)[0].hidden).toBeUndefined();

        const RevisionAuditView = (await import("../../../src/structures/views/RevisionAuditView.js")).default;
        const singleView = new RevisionAuditView({ hidden: "delete", fetch: () => {}, getLabel: () => "" });
        expect(singleView.hidden).toEqual(["delete"]);
        const multiView = new RevisionAuditView({
            hidden: ["import", "update"],
            fetch: () => {},
            getLabel: () => ""
        });
        expect(multiView.hidden).toEqual(["import", "update"]);
    });

    test("binds pages to the admin's DM and checks the current actor and command generation", async () => {
        await addAdmin(runtime, user);
        await ctx.send("add 1h");
        await ctx.send("add 2h");
        const handler = runtime.client.interactionHandler;
        await ctx.send("audit --limit 1");
        const message = await dm.mock.results[0].value;
        const next = getButton(message, "next");
        const query = vi.spyOn(manager, "audit");

        await handler.execute(ctx.click(message, next, { user: createDiscordUser() }));
        expect(query).not.toHaveBeenCalled();
        const level = vi.spyOn(runtime.client.permManager, "maxLevel").mockResolvedValue(0);
        const revoked = ctx.click(message, next);
        await handler.execute(revoked);
        expect(revoked.calls[0][1].content).toContain("no longer available");
        expect(query).not.toHaveBeenCalled();
        level.mockRestore();

        await ctx.send("audit --limit 1");
        const second = await dm.mock.results[1].value;
        await runtime.client.commandManager.reloadCommands();
        query.mockClear();
        await handler.execute(ctx.click(second, getButton(second, "next")));
        expect(query).not.toHaveBeenCalled();
    });

    test("uses the configured disabled-permissions behavior without an independent gate", async () => {
        await cleanupRuntime(runtime);
        runtime = await createCommandRuntime({ loadHandlers: true, config: { features: { permissions: false } } });
        ctx = createInteractionCommandContext(runtime, "r", { author: createDiscordUser({ id: user, send: dm }) });
        await ctx.send("audit");
        expect(dm).toHaveBeenCalledTimes(1);
    });
});
