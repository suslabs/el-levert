import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addAdmin,
    cleanupRuntime,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton
} from "../../helpers/commandHarness.js";

let runtime, ctx, manager, handler, group;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    await addAdmin(runtime);

    manager = runtime.client.permManager;
    handler = runtime.client.interactionHandler;

    group = await manager.addGroup("mods", 5, true);
    await manager.add(group, "alice-id", true);

    ctx = createInteractionCommandContext(runtime, "perm", {
        author: { id: "admin-user", username: "admin" }
    });
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("perm remove command", () => {
    test("requires confirmation for a single membership and supports --skip", async () => {
        const prompt = await ctx.send("remove mods alice");
        expect(await manager.isInGroup("mods", "alice-id")).toBe(true);

        const click = ctx.click(prompt, getButton(prompt, "confirm"));
        await handler.execute(click);
        expect((await click.fetchReply()).content).toContain("Removed user");
        expect(await manager.isInGroup("mods", "alice-id")).toBe(false);

        await manager.add(group, "alice-id", true);
        expect((await ctx.send("remove mods alice alice --skip")).content).toContain("<user>");
        expect((await ctx.send("remove mods alice --skip")).content).toContain("Removed user");
        expect((await ctx.send("remove mods alice --skip")).content).toContain("is not in group");
    });

    test("does not remove a replacement membership on a stale confirmation", async () => {
        const prompt = await ctx.send("remove mods alice");
        await manager.remove(group, "alice-id", true);
        await manager.add(group, "alice-id", true);

        const click = ctx.click(prompt, getButton(prompt, "confirm"));
        await handler.execute(click);

        expect((await click.fetchReply()).content).toContain("changed");
        expect(await manager.isInGroup("mods", "alice-id")).toBe(true);
    });
});
