import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createCommandRuntime } from "../../helpers/commandHarness.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";
import { createReminderContext, getButton } from "../../helpers/reminderHarness.js";

let runtime, ctx, handler, manager;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ctx = createReminderContext(runtime);
    handler = runtime.client.interactionHandler;
    manager = runtime.client.reminderManager;
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder remove_all", () => {
    test("requires confirmation, checks ownership and only consumes one click", async () => {
        expect((await ctx.send("remove_all")).content).toContain("don't have any reminders");
        await ctx.send("add 1h");
        expect((await ctx.send("delete_all yes")).content).not.toContain("Remove all 1");

        const page = await ctx.send("delete_all");
        expect(page.content).toContain("Remove all 1 reminder?");
        const confirm = getButton(page, "confirm");
        const visitor = ctx.click(page, confirm, { user: createDiscordUser({ id: "visitor" }) });
        await handler.execute(visitor);
        expect(visitor.calls[0][1].content).toContain("Only the owner");

        const write = vi.spyOn(manager, "removeAll");
        const first = ctx.click(page, confirm);
        await Promise.all([handler.execute(first), handler.execute(ctx.click(page, confirm))]);
        expect(write).toHaveBeenCalledTimes(1);
        expect((await first.fetchReply()).content).toContain("Removed all 1 reminder");
        expect(await manager.exists(ctx.user)).toBe(false);
        expect(await manager.listDeleted(ctx.user)).toHaveLength(1);
        await handler.execute(ctx.click(page, confirm));
        expect(write).toHaveBeenCalledTimes(1);
    });

    test("cancels, rejects replacement at equal count and checks busy and denied actors again", async () => {
        await ctx.send("add 1h");
        const cancel = await ctx.send("remove_all");
        await handler.execute(ctx.click(cancel, getButton(cancel, "cancel")));
        await handler.execute(ctx.click(cancel, getButton(cancel, "confirm")));
        expect(await manager.exists(ctx.user)).toBe(true);

        const page = await ctx.send("remove_all");
        const confirm = getButton(page, "confirm");
        const click = () => ctx.click(page, confirm);
        await runtime.client.commandHandler.runForUser(ctx.user, () => handler.execute(click()));
        expect(await manager.exists(ctx.user)).toBe(true);

        const deny = vi.spyOn(ctx.command.getSubcmd("remove_all"), "canExecute").mockReturnValue(false);
        await handler.execute(click());
        expect(await manager.exists(ctx.user)).toBe(true);
        deny.mockRestore();

        await ctx.send("remove 1");
        await ctx.send("add 2h");
        const stale = click();
        await handler.execute(stale);
        expect((await stale.fetchReply()).content).toContain("changed");
        expect(await manager.exists(ctx.user)).toBe(true);
    });
});
