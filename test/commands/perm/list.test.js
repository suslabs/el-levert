import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    addAdmin,
    cleanupRuntime,
    createCommandRuntime,
    createInteractionCommandContext
} from "../../helpers/commandHarness.js";

let runtime, ctx, manager;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    manager = runtime.client.permManager;
    ctx = createInteractionCommandContext(runtime, "perm");

    await addAdmin(runtime, ctx.user);
    const mods = await manager.addGroup("mods", 5, true);
    await manager.add(mods, "alice-id", true);
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("perm list command", () => {
    test("lists registered permissions and clamps an out-of-range page", async () => {
        const out = await ctx.send("list");
        expect(out.content).toContain("Registered permissions");
        expect(out.embeds).toHaveLength(1);

        const page = await ctx.send("list --page 9 --limit 1");
        expect(page.embeds[0].description).toContain("3\\. Group **mods**");
        expect(page.embeds[0].description).not.toContain("admins");
    });

    test("exports only the oversized page unless the caller requests all groups", async () => {
        const list = vi.spyOn(manager.perm_db, "listUsers");
        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 20 });

        const page = await ctx.send("list --page 3 --limit 1");
        const text = page.files[0].attachment.toString();
        expect(text).toContain("alice-id");
        expect(text).not.toContain("admins");
        expect(list.mock.calls).toEqual([[["mods"]]]);

        const all = await ctx.send("list --all");
        const [file] = all.files;
        expect(file.name).toBe("permissions.txt");
        const dump = file.attachment.toString();
        expect(dump).toContain("owner");
        expect(dump).toContain("admins");
        expect(dump).toContain("mods");
        expect(dump).toContain("alice-id");
        expect(list).toHaveBeenCalledTimes(2);
    });
});
