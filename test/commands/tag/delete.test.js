import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addTag,
    cleanupRuntime,
    createCommandRuntime,
    createInteractionCommandContext,
    getButton
} from "../../helpers/commandHarness.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";

let runtime, ctx, manager, handler;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ctx = createInteractionCommandContext(runtime, "tag");
    manager = runtime.client.tagManager;
    handler = runtime.client.interactionHandler;

    await addTag(runtime, "alpha", "body", ctx.user);
    await addTag(runtime, "beta", "body", ctx.user);
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag delete command", () => {
    test("confirms a batch once and keeps controls author-only", async () => {
        const prompt = await ctx.send("delete alpha beta");

        expect(prompt.content).toContain("Delete 2 tags");
        expect(await manager.exists(["alpha", "beta"])).toEqual([true, true]);

        const id = getButton(prompt, "confirm"),
            foreign = ctx.click(prompt, id, { user: createDiscordUser({ id: "visitor" }) });

        await handler.execute(foreign);
        expect(foreign.calls[0][1].content).toContain("Only the owner");

        const click = ctx.click(prompt, id);
        await Promise.all([handler.execute(click), handler.execute(ctx.click(prompt, id))]);

        expect((await click.fetchReply()).content).toContain("Deleted 2 tags");
        expect(await manager.exists(["alpha", "beta"])).toEqual([false, false]);
    });

    test("rejects stale batches, missing names and duplicate names and supports --skip", async () => {
        const prompt = await ctx.send("delete alpha beta");
        await ctx.send("edit beta changed");

        const click = ctx.click(prompt, getButton(prompt, "confirm"));
        await handler.execute(click);
        expect((await click.fetchReply()).content).toContain("changed");
        expect(await manager.exists(["alpha", "beta"])).toEqual([true, true]);

        await ctx.send("delete alpha missing --skip");
        await ctx.send("delete alpha ALPHA --skip");
        expect(await manager.exists(["alpha", "beta"])).toEqual([true, true]);

        expect((await ctx.send("delete alpha --skip")).content).toContain("Deleted tag");
        expect(await manager.fetch("alpha")).toBeNull();
    });

    test("rolls back the entire batch including its revisions when one deletion fails", async () => {
        await manager.tag_db.db.exec(`
            CREATE TRIGGER reject_beta BEFORE DELETE ON Tags WHEN OLD.name = 'beta'
            BEGIN
                SELECT RAISE(ABORT, 'delete failed');
            END;
        `);

        await expect(ctx.send("delete alpha beta --skip")).rejects.toThrow("delete failed");
        expect(await manager.exists(["alpha", "beta"])).toEqual([true, true]);

        const history = await manager.audit({ operation: "delete" });
        expect(history.items).toEqual([]);
    });

    test("warns about external direct and pipeline aliases and excludes in-batch tags", async () => {
        await addTag(runtime, "echo_tag", "body", ctx.user);
        await ctx.send("alias e1 echo_tag");
        await ctx.send("alias e2 e1");
        await ctx.send("alias s stream");
        await ctx.send("alias shout s echo_tag $ | upper");
        await ctx.send("alias broken stream echo_tag > > upper");

        const singlePrompt = await ctx.send("delete echo_tag");
        expect(singlePrompt.content).toContain("Direct aliases that will break: **e1**, **e2**.");
        expect(singlePrompt.content).toContain("Pipeline alias that will break: **shout**.");
        expect(singlePrompt.content).not.toContain("broken");

        const batchPrompt = await ctx.send("delete echo_tag e1");
        expect(batchPrompt.content).toContain("Direct alias that will break: **e2**.");
        expect(batchPrompt.content).not.toContain("**e1**");
        expect(batchPrompt.content).toContain("Pipeline alias that will break: **shout**.");

        const skipped = await ctx.send("delete echo_tag --skip");
        expect(skipped.content).toContain("Deleted tag **echo\\_tag**.");
        expect(skipped.content).toContain("Direct aliases that may now be broken: **e1**, **e2**.");
        expect(skipped.content).toContain("Pipeline alias that may now be broken: **shout**.");
    });
});
