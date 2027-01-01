import { ButtonStyle } from "discord.js";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import CommandOperation from "../../../src/structures/command/CommandOperation.js";
import AIError from "../../../src/errors/AIError.js";
import AIPhases from "../../../src/structures/ai/AIPhases.js";
import DiscordUtil from "../../../src/util/DiscordUtil.js";

import { cleanupRuntime, createCommandRuntime } from "../../helpers/commandHarness.js";
import { createDiscordMessage } from "../../helpers/discordStubs.js";

let runtime, view, AIReplyView, AIAnswerParser, AISession, AIRequest;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true,
        config: { features: { ai: true } },
        auth: { geminiKey: "test-key" }
    });
    ({ default: AIAnswerParser } = await import("../../../src/ai/AIAnswerParser.js"));
    ({ default: AISession } = await import("../../../src/ai/AISession.js"));
    ({ default: AIRequest } = await import("../../../src/structures/ai/AIRequest.js"));

    const CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;
    AIReplyView = (await import("../../../src/structures/views/AIReplyView.js")).default;

    const ctx = new CommandContext({ message: createDiscordMessage("%ask query") });
    view = new AIReplyView(runtime.client.replyDelivery.renderer);
    view.createSession(ctx, {
        id: "cancel-1",
        timeout: 0
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
    runtime = null;
});

const render = reply => runtime.client.replyDelivery.renderer.render(reply);
const embedOf = reply => render(reply).embeds[0];

function session(steps, text = "", finishing = false, options = {}) {
    const inst = new AISession(new AIRequest({}));

    inst.steps = steps;
    inst.text = text;
    inst.finishing = finishing;
    inst.images = [];

    if (options.canAnswerNow) {
        inst._stepController = new AbortController();
    }

    if (options.answerNowRequested) {
        inst.answerNow();
    }

    return inst;
}

describe("AIReplyView", () => {
    test("shows the current phase in the header and each tool status", () => {
        const embed = embedOf(
            view.renderProgress(
                session([
                    { phase: AIPhases.reading, emoji: "🏷️", status: 'Reading tag "steel"' },
                    { phase: AIPhases.searching, emoji: "🌐", status: 'Searching the web for "test_*"' }
                ])
            )
        );

        expect(embed.author.name).toBe("Test Rabbit - Searching...");
        expect(embed.description).toBe('🏷️ *Reading tag "steel"...*\n🌐 *Searching the web for "test\\_\\*"...*');
        expect(embed.color).toBeUndefined();
    });

    test("previews the streamed answer and the finishing step", () => {
        const steps = [{ phase: AIPhases.searching, emoji: "🌐", status: 'Searching the web for "test"' }],
            embed = embedOf(view.renderProgress(session(steps, `Here are the results: ${"x".repeat(300)}`, true)));

        const [status, preview] = embed.description.split("\n\n"),
            [text, finishing] = preview.split("\n");

        expect(status).toBe('🌐 *Searching the web for "test"...*');
        expect(text).toHaveLength(AIReplyView.maxPreviewLength);
        expect(text.endsWith("...")).toBe(true);
        expect(finishing).toBe("*Finishing response...*");
    });

    test("status updates swap old buttons for a red cancel button and clear attachments", () => {
        const operation = new CommandOperation(view.session.ownerId);
        view.session.bindOperation(operation);

        operation.run(() => {
            const payload = render(view.renderInitial()),
                [button] = payload.components[0].toJSON().components;

            expect(button).toMatchObject({
                label: "Cancel",
                style: ButtonStyle.Danger,
                custom_id: `cancel:stop:cancel-1?scope=${operation.id}`
            });
            expect(payload.attachments).toEqual([]);
        });
    });

    test("shows several images as a grid of embeds sharing one URL", () => {
        const images = ["https://img.test/a.png", "https://img.test/b.png"],
            payload = render(
                view.renderResult({
                    answer: "Pics.",
                    sources: [],
                    followUps: [],
                    files: [],
                    images,
                    models: ["m"],
                    tokens: 1,
                    reasoning: 0,
                    elapsed: 12345
                })
            );

        const embeds = payload.embeds;

        expect(embeds.map(embed => [embed.url, embed.image.url])).toEqual([
            [images[0], images[0]],
            [images[0], images[1]]
        ]);
    });

    test("suppresses duplicate attachment image lines in a preview and preserves examples", () => {
        const code = ["```md", "![Example](attachment://pex.jpg)", "```"].join("\n"),
            unknown = "![Another file](attachment://other.jpg)";

        const progress = session([], ["PEX pipe.", "![PEX](attachment:pex.jpg)", code, unknown].join("\n"));
        progress.images.push("attachment://pex.jpg");

        const embed = embedOf(view.renderProgress(progress));

        expect(embed.description).toContain(code);
        expect(embed.description).toContain(unknown);
        expect(embed.description).not.toContain("![PEX](attachment:pex.jpg)");
    });

    test("renders an attached image without a description when the answer only references that image", () => {
        const payload = render(
            view.renderResult({
                answer: "![PEX](attachment://pex.jpg)",
                sources: [],
                followUps: [],
                files: [{ name: "pex.jpg", content: Buffer.from([255, 216, 255]) }],
                images: ["attachment://pex.jpg"],
                models: ["m"],
                tokens: 1,
                reasoning: 0,
                elapsed: 0
            })
        );
        const [embed] = payload.embeds;

        expect(embed.description).toBeUndefined();
        expect(embed.image.url).toBe("attachment://pex.jpg");
        expect(payload.files.map(file => file.name)).toEqual(["pex.jpg"]);
    });

    test("only shows the latest status lines", () => {
        const steps = Array.from({ length: 8 }, (_, i) => ({
                phase: AIPhases.running,
                emoji: "💻",
                status: `Step ${i}`
            })),
            lines = embedOf(view.renderProgress(session(steps))).description.split("\n");

        expect(lines).toHaveLength(AIReplyView.maxStatusLines);
        expect(lines.at(-1)).toBe("💻 *Step 7...*");
    });

    test("keeps sources and attaches the full answer when trimming a long one", () => {
        const payload = render(
            view.renderResult({
                answer: "a".repeat(5000),
                sources: ["https://example.test/page"],
                followUps: [],
                files: [],
                images: [],
                models: ["test-model"],
                tokens: 1234567,
                reasoning: 0,
                elapsed: 12345
            })
        );

        const [embed] = payload.embeds;

        expect(DiscordUtil.embedComponentsOverSizeLimit(embed, { total: DiscordUtil.embedCharLimit })).toBe(false);
        expect(embed.description.endsWith("Sources:\n1. https://example.test/page")).toBe(true);
        expect(embed.footer.text).toBe("Models: test-model | 1,234,567 tok | 12.3s");
        expect(payload.components).toEqual([]);
        expect(payload.attachments).toEqual([]);
        expect(payload.files.map(file => file.name)).toEqual(["answer.md"]);
        expect(payload.files[0].attachment.toString()).toBe("a".repeat(5000));
    });

    test("budgets for escaped mentions and saves an oversized source in the answer attachment", () => {
        const answer = "@everyone ".repeat(500).trim();
        const oversizedSource = `https://example.test/${"x".repeat(4500)}`;
        const payload = render(
            view.renderResult({
                answer,
                sources: [oversizedSource, "Quest A"],
                followUps: [AIAnswerParser.describeFollowUp("What next?")],
                files: [],
                images: [],
                models: ["test-model"],
                tokens: 1,
                reasoning: 0,
                elapsed: 12345
            })
        );

        const [embed] = payload.embeds;

        expect(DiscordUtil.embedComponentsOverSizeLimit(embed, { total: DiscordUtil.embedCharLimit })).toBe(false);
        expect(embed.description).toContain("Sources:\n1. Quest A");
        expect(embed.description).toContain("Follow-ups:\n1. What next?");
        expect(payload.files[0].attachment.toString()).toBe(`${answer}\n\nSources:\n1. ${oversizedSource}\n2. Quest A`);
    });

    test("gives the overflow attachment its own name when a tool already attached answer.md", () => {
        const answer = "a".repeat(5000);
        const payload = render(
            view.renderResult({
                answer,
                sources: [],
                followUps: [],
                files: [{ name: "answer.md", content: "File from a tool." }],
                images: [],
                models: ["test-model"],
                tokens: 1,
                reasoning: 0,
                elapsed: 12345
            })
        );

        expect(payload.files.map(file => [file.name, file.attachment.toString()])).toEqual([
            ["answer.md", "File from a tool."],
            ["answer-2.md", answer]
        ]);
    });

    test("fits oversized errors inside the entire embed budget", () => {
        const embed = embedOf(view.renderError(new AIError("verbose error ".repeat(400))));

        expect(DiscordUtil.embedComponentsOverSizeLimit(embed, { total: DiscordUtil.embedCharLimit })).toBe(false);
        expect(embed.description).toContain("Verbose error");
        expect(embed.description.endsWith("...")).toBe(true);
    });

    test("preserves bold in follow-ups and binds their buttons to the session", () => {
        const question = "Show me the **Distillation Tower** recipes for **Crude Oil**?";
        const followUps = [question, "Two_?"].map(AIAnswerParser.describeFollowUp);
        const id = view.session.id;

        const payload = render(
            view.renderResult({
                answer: "Answer.",
                sources: [],
                followUps,
                files: [],
                images: [],
                models: ["test-model"],
                tokens: 1,
                reasoning: 0,
                elapsed: 12345
            })
        );

        const buttons = payload.components[0].toJSON().components;

        expect(payload.embeds[0].description).toBe(`Answer.\n\nFollow-ups:\n1. ${question}\n2. Two\\_?`);
        expect(buttons.map(button => [button.label, button.custom_id])).toEqual([
            ["1", `ai:followup:${id}?index=0`],
            ["2", `ai:followup:${id}?index=1`]
        ]);
    });

    test("places Ask… inline with follow-ups and wraps it when the row already has 5 choices", async () => {
        const CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;
        const ctx = new CommandContext({ message: createDiscordMessage("%ask query") });
        const askView = new AIReplyView(runtime.client.replyDelivery.renderer, {
            createReply: () => null
        });
        askView.createSession(ctx, { id: "inline-1", timeout: 0 });

        const makeResult = count => ({
            answer: "Answer.",
            sources: [],
            followUps: Array.from({ length: count }, (_, i) => AIAnswerParser.describeFollowUp(`Option ${i + 1}?`)),
            files: [],
            images: [],
            models: ["test-model"],
            tokens: 1,
            reasoning: 0,
            elapsed: 1000
        });

        const inlinePayload = render(askView.renderResult(makeResult(2)));
        expect(inlinePayload.components).toHaveLength(1);
        expect(inlinePayload.components[0].toJSON().components.map(button => button.label)).toEqual(["1", "2", "Ask…"]);

        const wrappedPayload = render(askView.renderResult(makeResult(5)));
        expect(wrappedPayload.components).toHaveLength(2);
        expect(wrappedPayload.components[0].toJSON().components.map(button => button.label)).toEqual([
            "1",
            "2",
            "3",
            "4",
            "5"
        ]);
        expect(wrappedPayload.components[1].toJSON().components.map(button => button.label)).toEqual(["Ask…"]);
    });

    test("renders errors with a red border and no footer", () => {
        const embed = embedOf(view.renderError(new AIError("ran out of time")));

        expect(embed).toEqual({
            author: { name: "Test Rabbit", icon_url: "https://example.test/icon.png" },
            color: AIReplyView.errorColor,
            description: expect.stringContaining("Ran out of time.")
        });
    });

    test("reads expert mode back from an answer's footer", () => {
        const message = text => ({ embeds: [{ description: "Answer.", footer: { text } }] });

        expect(AIReplyView.isExpertAnswer(message("Models: m | 10 tok | 1s | Expert mode"))).toBe(true);
        expect(AIReplyView.isExpertAnswer(message("Models: m | 10 tok | 1s"))).toBe(false);
        expect(AIReplyView.isExpertAnswer({ embeds: [{ description: "No footer." }] })).toBe(false);
        expect(AIReplyView.isExpertAnswer({ embeds: [] })).toBe(false);
    });

    test("prefixes answers with the selected follow-up and keeps it within the embed limit", () => {
        const question = "Show me **Steel_Ingot** recipes?";
        const followUpView = new AIReplyView(runtime.client.replyDelivery.renderer, {
            followUp: AIAnswerParser.describeFollowUp(question)
        });

        const shortPayload = render(
            followUpView.renderResult({
                answer: "Answer.",
                sources: [],
                followUps: [],
                files: [],
                images: [],
                models: ["test-model"],
                tokens: 1,
                reasoning: 0,
                elapsed: 1000
            })
        );

        expect(shortPayload.embeds[0].description).toBe(
            "*Follow-up selected:* Show me **Steel\\_Ingot** recipes?\n\nAnswer."
        );

        const longAnswer = "a".repeat(5000);
        const longPayload = render(
            followUpView.renderResult({
                answer: longAnswer,
                sources: [],
                followUps: [],
                files: [],
                images: [],
                models: ["test-model"],
                tokens: 1,
                reasoning: 0,
                elapsed: 1000
            })
        );

        const [embed] = longPayload.embeds;

        expect(DiscordUtil.embedComponentsOverSizeLimit(embed, { total: DiscordUtil.embedCharLimit })).toBe(false);
        expect(embed.description.startsWith("*Follow-up selected:* Show me **Steel\\_Ingot** recipes?\n\n")).toBe(true);
        expect(longPayload.files[0].attachment.toString()).toBe(longAnswer);
    });

    test("supports overriding error formatting cleanly via formatError option or subclass hook", () => {
        const custom = new AIReplyView(runtime.client.replyDelivery.renderer, {
            formatError: err => `Custom: ${err.message}`
        });

        expect(embedOf(custom.renderError(new AIError("quota exhausted"))).description).toBe("Custom: quota exhausted");
    });

    test("places Answer now next to Cancel during active runs and hides it once requested or finishing", async () => {
        const CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;
        const ctx = new CommandContext({ message: createDiscordMessage("%ask query") });
        const activeView = new AIReplyView(runtime.client.replyDelivery.renderer, {
            onAnswerNow: () => true
        });
        activeView.createSession(ctx, { id: "now-1", timeout: 0 });

        const operation = new CommandOperation(activeView.session.ownerId);
        activeView.session.bindOperation(operation);

        operation.run(() => {
            const initial = render(activeView.renderInitial()),
                initialButtons = initial.components[0].toJSON().components;

            expect(initialButtons.map(button => button.label)).toEqual(["Cancel"]);

            const interruptible = render(activeView.renderProgress(session([], "", false, { canAnswerNow: true }))),
                buttons = interruptible.components[0].toJSON().components;

            expect(buttons.map(button => button.label)).toEqual(["Answer now", "Cancel"]);
            expect(buttons[0]).toMatchObject({
                style: ButtonStyle.Primary,
                custom_id: `ai:answer-now:now-1?scope=${operation.id}`
            });
            expect(buttons[1]).toMatchObject({
                style: ButtonStyle.Danger,
                custom_id: `cancel:stop:now-1?scope=${operation.id}`
            });

            const finalPass = render(activeView.renderProgress(session([], "", false, { canAnswerNow: false })));
            expect(finalPass.components[0].toJSON().components.map(button => button.label)).toEqual(["Cancel"]);

            const wrapping = render(
                activeView.renderProgress(session([], "", false, { canAnswerNow: true, answerNowRequested: true }))
            );
            expect(wrapping.components[0].toJSON().components.map(button => button.label)).toEqual(["Cancel"]);
            expect(wrapping.embeds[0].description).toContain("*Wrapping up with what I found...*");

            const finishing = render(activeView.renderProgress(session([], "Draft", true)));
            expect(finishing.components[0].toJSON().components.map(button => button.label)).toEqual(["Cancel"]);
        });
    });
});
