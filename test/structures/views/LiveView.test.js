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
            statusEmoji: "🔧",
            renderResult: () => ""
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
            pingUser: "123456789",
            renderResult: () => ""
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

    test("supports custom subclass renderProgress shapes without breaking renderInitial", () => {
        class LogLiveView extends LiveView {
            renderProgress(logs) {
                const embed = this.createEmbed(`${this.title} - Output`);
                embed.setDescription(logs.join("\n"));

                return this.createPayload([embed], this.cancelControl.renderRows(this.session));
            }

            renderResult(out) {
                return `Final: ${out}`;
            }
        }

        const custom = new LogLiveView({ title: "Script" });
        custom.createSession(ctx, { id: "log-1", timeout: 0 });

        expect(embedOf(render(custom.renderInitial()))).toMatchObject({
            author: { name: "Script - Running..." },
            description: "⏳ *Running...*"
        });
        expect(embedOf(render(custom.renderProgress(["line 1", "line 2"])))).toMatchObject({
            author: { name: "Script - Output" },
            description: "line 1\nline 2"
        });
        expect(render(custom.renderResult("ok")).content).toBe("Final: ok");
    });

    test("an option renderer takes precedence over an inherited renderer and retains the view", () => {
        class ResultView extends LiveView {
            renderResult(value) {
                return `Inherited: ${value}`;
            }
        }

        const view = new ResultView({
            title: "Job",
            renderResult(value) {
                return `${this.title}: ${value}`;
            }
        });
        const { renderResult } = view;

        expect(render(renderResult("done")).content).toBe("Job: done");
    });

    test("preserves subclass prefix routing alongside cancel controls and supports disabling cancel buttons", async () => {
        class ActionLiveView extends LiveView {
            static customIdPrefix = "job";

            constructor(options) {
                super(options);
                this.retried = false;
            }

            async handleInteraction(ctx) {
                if (await super.handleInteraction(ctx)) {
                    return true;
                }

                if (ctx.interactionContext.componentId.action === "retry") {
                    this.retried = true;
                    return true;
                }

                return false;
            }

            renderResult(out) {
                return `Done: ${out}`;
            }
        }

        const actionView = new ActionLiveView({ title: "Runner", cancel: false }),
            session = actionView.createSession(ctx, { id: "act-1", timeout: 0 }),
            operation = new CommandOperation(session.ownerId);

        session.bindOperation(operation);
        runtime.client.interactionHandler.registerSession(session);

        await operation.run(async () => {
            expect(actionView.cancelControl).toBeNull();
            expect(render(actionView.renderInitial()).components).toEqual([]);

            const retryId = actionView.buildCustomId("retry"),
                click = createDiscordInteraction(retryId, { user: ctx.author });

            await expect(runtime.client.interactionHandler.execute(click)).resolves.toBe(true);
            expect(actionView.retried).toBe(true);
        });
    });

    test("handles FormattedText phases/errors, missing error messages, and option render hooks", async () => {
        const { fmt, bold } = await import("../../../src/structures/text/format.js");

        const custom = new LiveView({
            title: fmt`${bold("Runner")}`,
            renderInitial: () => "Starting...",
            renderCancelled: () => "Aborted!",
            formatError: err => fmt`${bold("Oops")}: ${err}`,
            renderResult: value => `Done: ${value}`
        });

        expect(render(custom.renderInitial())).toMatchObject({ content: "Starting..." });
        expect(embedOf(render(custom.renderProgress(fmt`${bold("Step")}`)))).toMatchObject({
            author: { name: "Runner - Step..." },
            description: "⏳ *Step...*"
        });
        expect(render(custom.renderCancelled())).toMatchObject({
            content: "Aborted!",
            embeds: [],
            components: []
        });
        expect(embedOf(render(custom.renderError("boom")))).toMatchObject({
            description: "**Oops**: boom"
        });

        const defaults = new LiveView({ title: "Task", renderResult: out => out });
        expect(embedOf(render(defaults.renderError(new HandlerError()))).description).toBe(
            ":no_entry_sign: An error occurred."
        );
        expect(embedOf(render(defaults.renderError("disk full"))).description).toBe(":no_entry_sign: Disk full.");
    });

    test("validates renderResult up front and rejects missing cancel handlers", async () => {
        class IncompleteView extends LiveView {}

        expect(() => new LiveView({ title: "Bare" })).toThrow(HandlerError);
        expect(() => new IncompleteView({ title: "Incomplete" })).toThrow(HandlerError);

        const withOption = new LiveView({
            title: "Configured",
            renderResult: value => new RawReplyView(`Done: ${value}`)
        });
        expect(render(withOption.renderResult("yes")).content).toBe("Done: yes");

        const operation = new CommandOperation(ctx.author.id),
            session = withOption.createSession(ctx, { id: "live-err", operation });
        runtime.client.interactionHandler.registerSession(session);

        await operation.run(async () => {
            const customId = withOption.cancelControl.renderRow(session).render().components[0].toJSON()
                .components[0].custom_id;
            const click = createDiscordInteraction(customId, { user: ctx.author });
            await expect(runtime.client.interactionHandler.execute(click)).resolves.toBe(false);
        });
    });
});
