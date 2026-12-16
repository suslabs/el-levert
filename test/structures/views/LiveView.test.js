import { ButtonStyle } from "discord.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction } from "../../helpers/discordStubs.js";

let runtime, ctx;
let LiveView, RawReplyView, CommandOperation, DiscordUtil, HandlerError;

const render = reply => runtime.client.replyDelivery.renderer.render(reply);

function embedOf(payload) {
    const embed = payload.embeds[0];
    return typeof embed.toJSON === "function" ? embed.toJSON() : embed;
}

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    LiveView = (await import("../../../src/structures/views/LiveView.js")).default;
    RawReplyView = (await import("../../../src/structures/views/RawReplyView.js")).default;
    CommandOperation = (await import("../../../src/structures/command/CommandOperation.js")).default;
    DiscordUtil = (await import("../../../src/util/DiscordUtil.js")).default;
    HandlerError = (await import("../../../src/errors/HandlerError.js")).default;
    ctx = createDiscordCommandContext(getCommand(runtime, "ping"), "", {
        handler: runtime.client.commandHandler
    });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("LiveView", () => {
    test("renders status steps, trimmed preview, finishing label, and cancel row", () => {
        const view = new LiveView({
            title: "Build Job",
            initialPhase: "Preparing",
            statusEmoji: "🔧"
        });
        const session = view.createSession(ctx, { id: "live-1", timeout: 0 }),
            operation = new CommandOperation(session.ownerId);

        session.bindOperation(operation);

        operation.run(() => {
            const initial = render(view.renderInitial());
            expect(embedOf(initial)).toMatchObject({
                author: { name: "Build Job - Preparing..." },
                description: "🔧 *Preparing...*"
            });

            const quick = render(view.renderProgress("Linking"));
            expect(embedOf(quick)).toMatchObject({
                author: { name: "Build Job - Linking..." },
                description: "🔧 *Linking...*"
            });

            const steps = Array.from({ length: 7 }, (_, i) => ({ emoji: "⚙️", status: `Step ${i}` })),
                progress = render(
                    view.renderProgress({
                        phase: "Compiling",
                        steps,
                        text: `log: ${"x".repeat(300)}`,
                        finishing: "Wrapping up"
                    })
                );

            const embed = embedOf(progress),
                [status, preview] = embed.description.split("\n\n"),
                [line, finishing] = preview.split("\n");

            expect(embed.author.name).toBe("Build Job - Compiling...");
            expect(status.split("\n")).toHaveLength(LiveView.maxStatusLines);
            expect(status.split("\n").at(-1)).toBe("⚙️ *Step 6...*");
            expect(line).toHaveLength(LiveView.maxPreviewLength);
            expect(line.endsWith("...")).toBe(true);
            expect(finishing).toBe("*Wrapping up...*");
            expect(progress.attachments).toEqual([]);

            const [button] = progress.components[0].toJSON().components;
            expect(button).toMatchObject({
                label: "Cancel",
                style: ButtonStyle.Danger,
                custom_id: `cancel:stop:live-1?scope=${operation.id}`
            });
        });
    });

    test("renders cancelled and error embeds while fitting oversized error text and clearing components", () => {
        const view = new LiveView({
            title: "Task",
            cancelMessage: "Task aborted.",
            pingUser: "123456789"
        });

        const cancelled = render(view.renderCancelled());
        expect(cancelled.content).toBe("<@123456789>");
        expect(cancelled.allowedMentions).toEqual({ parse: [], repliedUser: true, users: ["123456789"] });
        expect(embedOf(cancelled)).toMatchObject({
            color: LiveView.errorColor,
            description: ":no_entry_sign: Task aborted."
        });
        expect(cancelled.components).toEqual([]);
        expect(cancelled.attachments).toEqual([]);

        const errorPayload = render(view.renderError(new HandlerError(`${"@everyone ".repeat(500)}failed`)));
        expect(
            DiscordUtil.embedComponentsOverSizeLimit(embedOf(errorPayload), {
                total: DiscordUtil.embedCharLimit
            })
        ).toBe(false);
        expect(errorPayload.components).toEqual([]);
    });

    test("supports renderResult option and rejects unimplemented subclasses or missing cancel handlers", async () => {
        const bare = new LiveView({ title: "Bare" });
        expect(() => bare.renderResult({ ok: true })).toThrow(HandlerError);

        const withOption = new LiveView({
            title: "Configured",
            renderResult: value => new RawReplyView(`Done: ${value}`)
        });
        expect(render(withOption.renderResult("yes")).content).toBe("Done: yes");

        const operation = new CommandOperation(ctx.author.id),
            session = bare.createSession(ctx, { id: "live-err", operation });
        runtime.client.interactionHandler.registerSession(session);

        await operation.run(async () => {
            const customId = bare.cancelControl.renderRow(session).render().components[0].toJSON()
                .components[0].custom_id;
            const click = createDiscordInteraction(customId, { user: ctx.author });
            await expect(runtime.client.interactionHandler.execute(click)).resolves.toBe(false);
        });
    });
});
