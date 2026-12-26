import { afterEach, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";

let runtime;

afterEach(async () => {
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("ask status & Trace button", () => {
    test("routes %ask status / %a status / %ai status for mods and denies non-mods", { timeout: 25000 }, async () => {
        runtime = await createCommandRuntime({
            loadHandlers: true,
            config: {
                enableAI: true,
                enablePermissions: true,
                ai: {
                    models: ["gemini-test", "openrouter:vendor/free:free"],
                    enableTrace: true
                }
            },
            auth: { owner: "owner-1", geminiKey: "gem-secret", openrouterKey: "or-secret" }
        });

        const cmd = getCommand(runtime, "ask"),
            statusCmd = cmd.getSubcmd("status"),
            modLevel = runtime.client.permManager.getLevels().mod;

        expect(statusCmd).not.toBeNull();
        expect(cmd.canExecute(0)).toBe(true);
        expect(statusCmd.canExecute(0)).toBe(false);
        expect(statusCmd.canExecute(modLevel)).toBe(true);

        const modCtx = createDiscordCommandContext(cmd, "status", {
            msg: createDiscordMessage("%ask status", { author: createDiscordUser({ id: "mod-1" }) }),
            perm: modLevel
        });
        const modOut = await cmd.execute(modCtx);
        const rendered = runtime.client.replyDelivery.renderer.render(modOut);

        expect(rendered.content).toContain("AI models: 2 ready");
        expect(rendered.embeds[0].description).toContain("gemini-test");
        expect(rendered.embeds[0].description).toContain("vendor/free:free");
        expect(JSON.stringify(rendered)).not.toContain("gem-secret");
        expect(JSON.stringify(rendered)).not.toContain("or-secret");

        const userCtx = createDiscordCommandContext(cmd, "status", {
            msg: createDiscordMessage("%ai status", { author: createDiscordUser({ id: "user-1" }) }),
            perm: 0
        });
        const denied = runtime.client.replyDelivery.renderer.render(await cmd.execute(userCtx));
        expect(denied.content).toContain("Access denied");
    });

    test("Trace button renders ephemerally for mods and denies non-mods even on a mod's answer", async () => {
        runtime = await createCommandRuntime({
            loadHandlers: true,
            config: {
                enableAI: true,
                enablePermissions: true,
                ai: { enableTrace: true }
            },
            auth: { owner: "owner-1", geminiKey: "gem-secret" }
        });

        const AIReplyView = (await import("../../../src/structures/views/AIReplyView.js")).default;
        const CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;

        const modUser = createDiscordUser({ id: "owner-1", username: "Owner" }),
            normalUser = createDiscordUser({ id: "user-1", username: "Regular" });

        const trace = [
            {
                kind: "model",
                model: "gemini-test",
                key: 1,
                stream: true,
                forcedTool: null,
                outcome: "ok",
                status: 200,
                reason: null,
                elapsedMs: 120,
                tokens: 55,
                reasoning: 0,
                thinkingFallback: false
            }
        ];

        const view = new AIReplyView(runtime.client.replyDelivery.renderer);
        const ctx = new CommandContext({ message: createDiscordMessage("%ask hi", { author: modUser }), perm: 3 });

        view.createSession(ctx, { id: "trace-1", timeout: 0 });
        view.setTrace(trace);
        view.setFollowUps([], { turns: [] });
        runtime.client.interactionHandler.registerSession(view.session);

        const rendered = runtime.client.replyDelivery.renderer.render(
            view.renderResult({
                answer: "Hello",
                sources: [],
                followUps: [],
                files: [],
                images: [],
                models: ["gemini-test"],
                tokens: 55,
                reasoning: 0,
                elapsed: 120,
                trace
            })
        );
        const traceId = rendered.components[0].toJSON().components[0].custom_id;
        expect(traceId).toBe("ai:trace:trace-1");

        const userInteraction = createDiscordInteraction(traceId, { user: normalUser }),
            userReply = vi.spyOn(userInteraction, "reply");

        await runtime.client.interactionHandler.execute(userInteraction);
        expect(userReply).toHaveBeenCalledWith(
            expect.objectContaining({
                ephemeral: true,
                content: expect.stringContaining("Only moderators")
            })
        );

        const modInteraction = createDiscordInteraction(traceId, { user: modUser }),
            modReply = vi.spyOn(modInteraction, "reply");

        await runtime.client.interactionHandler.execute(modInteraction);
        expect(modReply).toHaveBeenCalledWith(
            expect.objectContaining({
                ephemeral: true,
                content: expect.stringContaining("AI routing trace")
            })
        );
    });
});
