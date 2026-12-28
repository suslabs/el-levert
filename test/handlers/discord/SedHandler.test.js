import { Attachment, Collection, MessageType, RESTJSONErrorCodes } from "discord.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDiscordMessage } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;
let SedHandler;
let SedErrorTypes;
let Benchmark;
let handler;

function createPosterMessage(content, overrides = {}) {
    return {
        id: "target-1",
        content,
        attachments: new Collection(),
        author: {
            id: "poster-1",
            displayName: "Poster",
            displayAvatarURL: () => "https://example.com/avatar.png"
        },
        channel: {
            id: "channel-1",
            name: "general",
            type: 0
        },
        createdTimestamp: 1000,
        ...overrides
    };
}

function createTrackedReply(id = "reply-1") {
    const reply = {
        id,
        delete: vi.fn(async () => undefined)
    };

    reply.edit = vi.fn(async data => ({
        ...reply,
        ...data
    }));

    return reply;
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    ({ default: SedHandler } = await import("../../../src/handlers/discord/SedHandler.js"));
    ({ default: SedErrorTypes } = await import("../../../src/handlers/discord/SedErrorTypes.js"));
    ({ default: Benchmark } = await import("../../../src/util/misc/Benchmark.js"));

    Benchmark.clear();
    handler = new SedHandler(true);
    handler.load();
});

afterEach(async () => {
    Benchmark.clear();
    await handler.unload();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("SedHandler", () => {
    test("detects sed commands and finds the latest matching message", async () => {
        expect(handler.canSed("sed/foo/bar/")).toBe(true);
        expect(handler.canSed("hello")).toBe(false);

        handler.enabled = false;
        expect(handler.canSed("sed/foo/bar/")).toBe(false);
        handler.enabled = true;
        expect(handler.canSed(5)).toBe(false);

        runtime.client.fetchMessages = async () => [
            { id: "1", author: { id: runtime.client.botId }, content: "skip" },
            { id: "2", author: { id: "user" }, content: "sed/foo/bar/" },
            { id: "3", author: { id: "user" }, content: "hello foo" }
        ];

        const match = await handler._fetchMatch("channel", [[/foo/g]], "0");
        expect(match.id).toBe("3");

        runtime.client.fetchMessages = async () => null;
        await expect(handler._fetchMatch("channel", [[/foo/g]], "0")).resolves.toBeNull();
    });

    test("evaluates each rule's flags independently when matching targets", async () => {
        runtime.client.fetchMessages = async () => [
            createPosterMessage("lowercase baz", { id: "wrong-case" }),
            createPosterMessage("uppercase BAZ", { id: "exact-case" })
        ];

        const msg = createDiscordMessage("sed/foo/bar/i /BAZ/qux/g", {
            reply: vi.fn(async data => data)
        });

        const embed = await handler.generateSed(msg, msg.content);
        expect(embed.data.description).toBe("uppercase qux");
    });

    test("preserves escaped backslashes while unescaping escaped slashes", () => {
        expect(SedHandler._parsePattern("a\\/b")).toBe("a/b");
        expect(SedHandler._parsePattern("a\\\\/b")).toBe("a\\\\/b");
        expect(SedHandler._parsePattern("a\\\\\\/b")).toBe("a\\\\/b");
        expect(SedHandler._parsePattern("a\\nb\\dc")).toBe("a\\nb\\dc");
    });

    test("generates replacement embeds and handles invalid input errors", async () => {
        runtime.client.fetchMessage = async () => createPosterMessage("hello foo");

        const replyMsg = createDiscordMessage("sed/foo/bar/", {
            type: MessageType.Reply,
            reference: {
                messageId: "1"
            },
            channel: {
                id: "2",
                name: "general",
                type: 0,
                sendTyping: async () => undefined
            },
            author: {
                id: "3",
                username: "Caller"
            },
            reply: vi.fn(async data => data)
        });

        const embed = await handler.generateSed(replyMsg, replyMsg.content);
        expect(embed.data.description).toContain("hello bar");

        await expect(handler.execute(createDiscordMessage("sed", { reply: vi.fn() }))).resolves.toBe(false);

        runtime.client.fetchMessage = async () => createPosterMessage("no match here");

        await expect(handler.execute(replyMsg)).resolves.toBe(true);
        expect(replyMsg.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("No matching text found")
            })
        );
    });

    test("handles image and non-image attachments like PreviewHandler", async () => {
        const imageAttach = new Attachment({
            id: "1",
            filename: "pic.png",
            content_type: "image/png",
            size: 100,
            url: "https://example.com/pic.png",
            proxy_url: "https://example.com/pic.png"
        });
        const videoAttach = new Attachment({
            id: "2",
            filename: "clip.mp4",
            content_type: "video/mp4",
            size: 200,
            url: "https://example.com/clip.mp4",
            proxy_url: "https://example.com/clip.mp4"
        });
        const unknownAttach = new Attachment({
            id: "3",
            filename: "data.bin",
            size: 50,
            url: "https://example.com/data.bin",
            proxy_url: "https://example.com/data.bin"
        });

        const msg = createDiscordMessage("sed/hello/hi/", {
            type: MessageType.Reply,
            reference: { messageId: "target-1" }
        });

        runtime.client.fetchMessage = async () =>
            createPosterMessage("hello world", {
                attachments: new Collection([[imageAttach.id, imageAttach]])
            });

        const imgWithText = await handler.generateSed(msg, "sed/hello/hi/");
        expect(imgWithText.data.image).toEqual({ url: imageAttach.url });
        expect(imgWithText.data.description).toBe("hi world");
        expect(imgWithText.data.description).not.toContain("Image (pic.png)");

        runtime.client.fetchMessage = async () =>
            createPosterMessage("hello", {
                attachments: new Collection([[imageAttach.id, imageAttach]])
            });

        const imgOnly = await handler.generateSed(msg, "sed/hello//");
        expect(imgOnly.data.image).toEqual({ url: imageAttach.url });
        expect(imgOnly.data.description).toContain(`[\\[Image (pic.png)\\]](${imageAttach.url})`);

        runtime.client.fetchMessage = async () =>
            createPosterMessage("hello world", {
                attachments: new Collection([[videoAttach.id, videoAttach]])
            });

        const videoWithText = await handler.generateSed(msg, "sed/hello/hi/");
        expect(videoWithText.data.image).toBeUndefined();
        expect(videoWithText.data.description).toContain("hi world");
        expect(videoWithText.data.description).toContain(`[\\[Video (clip.mp4)\\]](${videoAttach.url})`);

        runtime.client.fetchMessage = async () =>
            createPosterMessage("hello", {
                attachments: new Collection([[unknownAttach.id, unknownAttach]])
            });

        const unknownOnly = await handler.generateSed(msg, "sed/hello//");
        expect(unknownOnly.data.image).toBeUndefined();
        expect(unknownOnly.data.description).toContain(`[\\[Attachment (data.bin)\\]](${unknownAttach.url})`);

        const whitespaceReply = vi.fn(async data => data);
        const whitespaceMsg = createDiscordMessage("sed/hello/   /", {
            id: "ws-only-1",
            type: MessageType.Reply,
            reference: { messageId: "target-1" },
            reply: whitespaceReply
        });
        runtime.client.fetchMessage = async () => createPosterMessage("hello");

        await expect(handler.execute(whitespaceMsg)).resolves.toBe(true);
        expect(whitespaceReply.mock.calls[0][0].embeds[0].description).toBe("\u200b");

        runtime.client.fetchMessage = async () =>
            createPosterMessage(`hello ${"x".repeat(4000)}`, {
                attachments: new Collection([[videoAttach.id, videoAttach]])
            });

        const longReply = vi.fn(async data => data);
        const longAttachMsg = createDiscordMessage("sed/hello/hi/", {
            id: "long-attach-1",
            type: MessageType.Reply,
            reference: { messageId: "target-1" },
            reply: longReply
        });

        await expect(handler.execute(longAttachMsg)).resolves.toBe(true);
        const longDesc = longReply.mock.calls[0][0].embeds[0].description;
        expect(longDesc).toContain(`[\\[Video (clip.mp4)\\]](${videoAttach.url})`);
        expect(longDesc.length).toBeLessThanOrEqual(runtime.client.replyDelivery.renderer.getLimits(true).embed[0]);
    });

    test("reports missing targets, missing reply references, and structured error codes", async () => {
        runtime.client.fetchMessage = async () => null;

        const msg = createDiscordMessage("sed/foo/bar/", {
            type: MessageType.Reply,
            reference: { messageId: "deleted" },
            reply: vi.fn(async data => data)
        });

        await expect(handler.execute(msg)).resolves.toBe(true);
        expect(msg.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("No matching message found")
            })
        );

        const missingRefMsg = createDiscordMessage("sed/foo/bar/", {
            type: MessageType.Reply,
            reference: null,
            reply: vi.fn(async data => data)
        });

        await expect(handler.generateSed(missingRefMsg, missingRefMsg.content)).rejects.toMatchObject({
            name: "HandlerError",
            ref: { code: SedErrorTypes.noMatch }
        });

        await expect(handler.generateSed(msg, "sed//bar/")).rejects.toMatchObject({
            name: "HandlerError",
            ref: { code: SedErrorTypes.invalidInput }
        });
        expect(Benchmark.timepoints.has("sed_generate")).toBe(false);

        await expect(handler.generateSed(msg, "sed/foo/bar/zz")).rejects.toMatchObject({
            name: "HandlerError",
            ref: { code: SedErrorTypes.invalidFlags }
        });

        await expect(handler.generateSed(msg, "sed/[/bar/")).rejects.toMatchObject({
            name: "HandlerError",
            ref: { code: SedErrorTypes.invalidRegex }
        });

        await expect(handler.generateSed(msg, "sed/foo/bar/y")).rejects.toMatchObject({
            name: "HandlerError",
            ref: { code: SedErrorTypes.invalidFlags }
        });
    });

    test("labels the failing expression index in multi-expression commands", async () => {
        const firstMsg = createDiscordMessage("sed/[/bar/ /foo/baz/", {
            id: "bad-expr-1",
            reply: vi.fn(async data => data)
        });

        await expect(handler.execute(firstMsg)).resolves.toBe(true);
        expect(firstMsg.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("for expression **1**")
            })
        );

        const secondReply = vi.fn(async data => data);
        const secondMsg = createDiscordMessage("sed/foo/bar/g /[/x", {
            id: "bad-expr-2",
            reply: secondReply
        });

        await expect(handler.execute(secondMsg)).resolves.toBe(true);
        expect(secondReply.mock.calls[0][0].content).toContain("expression **2**");
    });

    test("covers non-handler errors and multi-rule replacements", async () => {
        const msg = createDiscordMessage("sed/foo/bar/", {
            reply: vi.fn(async data => data)
        });

        const replyWithError = vi.spyOn(handler, "replyWithError").mockResolvedValue(undefined);
        const generateSed = vi.spyOn(handler, "generateSed").mockRejectedValueOnce(new Error("boom"));

        await expect(handler.execute(msg)).resolves.toBe(true);
        expect(replyWithError).toHaveBeenCalled();

        generateSed.mockRestore();
        replyWithError.mockRestore();

        runtime.client.fetchMessages = async () => [
            { id: "1", author: { id: runtime.client.botId }, content: "skip" },
            { id: "2", author: { id: "user" }, content: "sed/foo/bar/" },
            createPosterMessage("foo baz", { id: "3" })
        ];

        const embed = await handler.generateSed(msg, "sed/foo/bar/g /baz/qux/g");
        expect(embed.data.description).toContain("bar");
        expect(embed.data.description).toContain("qux");
    });

    test("edits the tracked sed reply in place on resubmit", async () => {
        runtime.client.fetchMessages = async () => [createPosterMessage("hello foo")];

        const tracked = createTrackedReply("reply-1");
        const sendTyping = vi.fn(async () => undefined);
        const msg = createDiscordMessage("sed/foo/bar/", {
            id: "sed-msg-1",
            channel: {
                id: "channel-1",
                name: "general",
                type: 0,
                sendTyping
            },
            reply: vi.fn(async () => tracked)
        });

        await expect(handler.execute(msg)).resolves.toBe(true);
        expect(sendTyping).toHaveBeenCalledTimes(1);
        expect(msg.reply).toHaveBeenCalledTimes(1);

        msg.content = "sed/foo/baz/";
        await expect(handler.resubmit(msg)).resolves.toBe(true);

        expect(tracked.delete).not.toHaveBeenCalled();
        expect(msg.reply).toHaveBeenCalledTimes(1);
        expect(sendTyping).toHaveBeenCalledTimes(1);
        expect(tracked.edit).toHaveBeenCalledWith({
            content: "",
            embeds: [expect.objectContaining({ description: "hello baz" })],
            attachments: [],
            components: []
        });

        msg.content = "sed/[/bar/";
        await expect(handler.resubmit(msg)).resolves.toBe(true);

        expect(tracked.edit).toHaveBeenLastCalledWith({
            content: expect.stringContaining("Invalid regex or flags"),
            embeds: [],
            attachments: [],
            components: []
        });

        const generateSpy = vi.spyOn(handler, "generateSed").mockRejectedValueOnce(new Error("boom"));
        msg.content = "sed/foo/qux/";
        await expect(handler.resubmit(msg)).resolves.toBe(true);
        generateSpy.mockRestore();

        expect(tracked.edit).toHaveBeenLastCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("Encountered exception"),
                embeds: [],
                attachments: [],
                components: [],
                files: [expect.any(Object)]
            })
        );
    });

    test("deletes stale sed replies and lets later handlers run when edited to non-sed or invalid input", async () => {
        runtime.client.fetchMessages = async () => [createPosterMessage("hello foo")];

        const tracked1 = createTrackedReply("reply-1");
        const msg1 = createDiscordMessage("sed/foo/bar/", {
            id: "sed-msg-1",
            reply: vi.fn(async () => tracked1)
        });

        await handler.execute(msg1);
        msg1.content = "nevermind";
        await expect(handler.resubmit(msg1)).resolves.toBe(false);
        expect(tracked1.delete).toHaveBeenCalledTimes(1);
        expect(handler.getReply(msg1)).toBeNull();

        const tracked2 = createTrackedReply("reply-2");
        const msg2 = createDiscordMessage("sed/foo/bar/", {
            id: "sed-msg-2",
            reply: vi.fn(async () => tracked2)
        });

        await handler.execute(msg2);
        msg2.content = "sed//bar/";
        await expect(handler.resubmit(msg2)).resolves.toBe(false);
        expect(tracked2.delete).toHaveBeenCalledTimes(1);
        expect(handler.getReply(msg2)).toBeNull();
    });

    test("sends a new reply on resubmit when no prior reply exists or the tracked reply was deleted", async () => {
        runtime.client.fetchMessages = async () => [createPosterMessage("hello foo")];

        const fresh = createTrackedReply("reply-fresh");
        const noPriorMsg = createDiscordMessage("sed/foo/bar/", {
            id: "msg-no-prior",
            reply: vi.fn(async () => fresh)
        });

        await expect(handler.resubmit(noPriorMsg)).resolves.toBe(true);
        expect(noPriorMsg.reply).toHaveBeenCalledWith({
            embeds: [expect.objectContaining({ description: "hello bar" })]
        });

        const deletedErr = Object.assign(new Error("Unknown Message"), { code: RESTJSONErrorCodes.UnknownMessage });
        const stale = createTrackedReply("reply-stale");
        stale.edit = vi.fn(async () => {
            throw deletedErr;
        });

        const recreated = createTrackedReply("reply-recreated");
        const recreatedMsg = createDiscordMessage("sed/foo/bar/", {
            id: "msg-stale",
            reply: vi.fn().mockResolvedValueOnce(stale).mockResolvedValueOnce(recreated)
        });

        await handler.execute(recreatedMsg);

        recreatedMsg.content = "sed/foo/baz/";
        await expect(handler.resubmit(recreatedMsg)).resolves.toBe(true);
        expect(stale.edit).toHaveBeenCalledTimes(1);
        expect(recreatedMsg.reply).toHaveBeenNthCalledWith(2, {
            embeds: [expect.objectContaining({ description: "hello baz" })]
        });
        expect(handler.getReply(recreatedMsg)).toBe(recreated);
    });

    test("aborts sed execution and edits tracked reply in place when rate limited", async () => {
        const RateLimiter = (await import("../../../src/util/misc/RateLimiter.js")).default;
        const MessageHandler = (await import("../../../src/handlers/discord/MessageHandler.js")).default;

        MessageHandler.rateLimiter = new RateLimiter(1, 5000);
        runtime.client.fetchMessages = async () => [createPosterMessage("a")];

        const tracked = createTrackedReply("reply-rate");
        const msg1 = createDiscordMessage("sed/a/b/", {
            id: "rate-msg-1",
            author: { id: "user-sed" },
            reply: vi.fn(async () => tracked)
        });

        await handler.execute(msg1);

        msg1.content = "sed/a/c/";
        await expect(handler.resubmit(msg1)).resolves.toBe(true);
        expect(msg1.reply).toHaveBeenCalledTimes(1);
        expect(tracked.edit).toHaveBeenCalledWith({
            content: expect.stringContaining("slow down"),
            embeds: [],
            attachments: [],
            components: []
        });

        const msg2 = createDiscordMessage("sed/a/b/", {
            id: "rate-msg-2",
            author: { id: "user-sed" },
            reply: vi.fn(async data => data)
        });

        await expect(handler.execute(msg2)).resolves.toBe(true);
        expect(msg2.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("slow down")
            })
        );

        MessageHandler.resetRateLimiter();
    });

    test("stops send timing without swallowing unexpected reply rejections", async () => {
        runtime.client.fetchMessages = async () => [createPosterMessage("hello foo")];

        const msg = createDiscordMessage("sed/foo/bar/", {
            reply: vi.fn(async () => ({ id: "reply-1" }))
        });

        vi.spyOn(handler, "editReply").mockRejectedValueOnce(new Error("unexpected send failure"));

        await expect(handler.execute(msg)).rejects.toThrow("unexpected send failure");
        expect(Benchmark.timepoints.has("sed_send")).toBe(false);
    });
});
