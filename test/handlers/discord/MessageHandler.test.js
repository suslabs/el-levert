import { RESTJSONErrorCodes } from "discord.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";
import DiscordUtil from "../../../src/util/DiscordUtil.js";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";
import {
    createDiscordChannel,
    createDiscordInteraction,
    createDiscordMessage,
    defaultReplyValue
} from "../../helpers/discordStubs.js";
import createHttpStubServer from "../../helpers/httpStubServer.js";

let runtime;
let MessageHandler;
let MessageLimitTypes;
let getEmoji;

function getRenderer() {
    const renderer = runtime.client.replyDelivery.renderer;
    renderer.useConfigLimits = true;
    renderer.setLimits({
        outCharLimit: 5,
        outLineLimit: 2,
        embedCharLimit: 20,
        embedLineLimit: 2
    });

    return renderer;
}

function createHandler() {
    class TestHandler extends MessageHandler {
        static $name = "testHandler";

        execute() {}
    }

    return new TestHandler(true, false);
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            outCharLimit: 50,
            outLineLimit: 2,
            embedCharLimit: 100,
            embedLineLimit: 3
        }
    });

    ({ default: MessageHandler } = await import("../../../src/handlers/discord/MessageHandler.js"));
    MessageLimitTypes = (await import("../../../src/client/reply/MessageLimitTypes.js")).default;
    ({ getEmoji } = await import("../../../src/LevertClient.js"));
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("MessageHandler", () => {
    test("renders structured text and keeps attachment buffers by reference", async () => {
        const { fmt, bold, userMention } = await import("../../../src/structures/text/format.js");
        const { renderer } = runtime.client.replyDelivery;
        const options = { limitType: MessageLimitTypes.none };

        const id = "123456789012345678";
        const name = "tag_*";
        const content = fmt`${bold(name)} for ${userMention(id)} (literal: ${"<@" + id + ">"})`;
        const attachment = Buffer.alloc(2 * Util.dataBytes.megabyte);
        const file = { attachment, name: "large.bin" };
        const rendered = renderer.render({ content, files: [file], pings: [id] }, options);

        expect(renderer.render(content, options).content).toBe(rendered.content);
        expect(rendered.content).toBe(`**tag\\_\\*** for <@${id}> (literal: \\<@${id}\\>)`);
        expect(rendered.allowedMentions.users).toEqual([id]);
        expect(rendered.files[0].attachment).toBe(attachment);
    });

    test("preserves formatted indentation and materializes embed fields in their output modes", async () => {
        const { bold, indent } = await import("../../../src/structures/text/format.js");
        const { renderer } = runtime.client.replyDelivery;
        const description = bold("_item_");
        const payload = {
            content: indent("indented"),
            embeds: [{ description, footer: { text: description } }]
        };

        const rendered = renderer.render(payload, { limitType: MessageLimitTypes.none });
        expect(rendered.content).toBe("    indented");
        expect(rendered.embeds[0].description).toBe("**\\_item\\_**");
        expect(rendered.embeds[0].footer.text).toBe("_item_");
        expect(payload.embeds[0].description).toBe(description);
    });

    test("counts escaped text against the reply character limit", async () => {
        const { fmt } = await import("../../../src/structures/text/format.js");
        const renderer = getRenderer();
        renderer.setLimits({ outCharLimit: 5 });

        const options = { limitType: MessageLimitTypes.error };

        expect(renderer.render(fmt`a_b`, options).content).toBe("a\\_b");
        expect(renderer.render(fmt`a_b_c`, options).content).toContain("Content is too long. (7 / 5)");
    });

    test("exports the original fragment as plain text on message overflow", async () => {
        const { bold } = await import("../../../src/structures/text/format.js");
        const renderer = getRenderer();

        const rendered = renderer.render(bold("_item_"));
        expect(rendered.files[0].attachment.toString()).toBe("_item_");
    });

    test("preserves portable text from a part whose Discord projection is empty", async () => {
        const { variant, TextFormats } = await import("../../../src/structures/text/format.js");
        const { default: ReplyView } = await import("../../../src/structures/views/ReplyView.js");
        const { default: ContentComponent } = await import("../../../src/structures/components/ContentComponent.js");
        const renderer = getRenderer();

        const portable = variant({ [TextFormats.plain]: "portable only" });
        const body = "a".repeat(75);
        const view = new ReplyView([new ContentComponent(portable), new ContentComponent(body)]);
        const rendered = renderer.render(view);

        expect(rendered.files[0].attachment.toString()).toBe(`portable only\n${body}`);
    });

    test("applies explicit user pings without enabling other mentions", () => {
        const renderer = getRenderer();

        const out = renderer.render(
            { content: "<@123> @everyone", pings: ["123"] },
            { limitType: MessageLimitTypes.none }
        );

        expect(out.content).toBe("<@123> \\@everyone");
        expect(out.allowedMentions).toEqual({ repliedUser: true, parse: [], users: ["123"] });
        expect(out).not.toHaveProperty("pings");

        const plain = renderer.render({ content: "<@123>" }, { limitType: MessageLimitTypes.none });
        expect(plain).not.toHaveProperty("allowedMentions");

        runtime.client.setOptions({ mentionUsers: true, pingReply: false });

        const restricted = renderer.render(
            { content: "<@123> <@456>", pings: ["123"] },
            { limitType: MessageLimitTypes.none }
        );

        expect(restricted.allowedMentions).toEqual({ repliedUser: false, parse: ["roles"], users: ["123"] });
    });

    test("escapes pings, formats embeds, and applies trim, file, and error limits", () => {
        const renderer = getRenderer();

        expect(DiscordUtil.escapeMassMentions("@everyone `@here`")).toBe("\\@everyone `@here`");
        expect(DiscordUtil.escapeMassMentions(null)).toBeNull();
        expect(getEmoji("missing")).toBe("");
        expect(renderer.render({ content: "  trimmed  " }, { limitType: MessageLimitTypes.none }).content).toBe(
            "trimmed"
        );

        const out = renderer.render(
            {
                content: "@here hello world",
                embeds: [
                    {
                        title: "@everyone",
                        description: "line one\nline two\nline three",
                        footer: {
                            text: "@here"
                        },
                        author: {
                            name: "@everyone"
                        },
                        fields: [
                            {
                                name: "@everyone",
                                value: "@here"
                            }
                        ]
                    }
                ]
            },
            {
                limitType: MessageLimitTypes.trim
            }
        );

        expect(out.content).toBe("\\@here...");
        expect(out.embeds[0].title).toContain("\\@everyone");
        expect(out.embeds[0].footer.text).toContain("\\@here");

        const fileOut = renderer.render(
            {
                content: "1234567890"
            },
            {
                limitType: MessageLimitTypes.file
            }
        );

        expect(fileOut.files).toHaveLength(1);

        expect(
            renderer.render(
                {
                    content: "a\nb\nc"
                },
                {
                    limitType: MessageLimitTypes.error
                }
            )
        ).toEqual({
            content: ":warning: Content has too many newlines. (3 / 2)"
        });

        expect(
            renderer.render(
                {
                    content: "ok",
                    embeds: [
                        {
                            description: "123456789012345678901234567890"
                        }
                    ]
                },
                {
                    limitType: MessageLimitTypes.error
                }
            )
        ).toEqual({
            content: ":warning: Embed is too long. (30 / 20)"
        });

        expect(
            renderer.render(
                {
                    embeds: [
                        {
                            fields: [{ name: "Title", value: "x".repeat(1025) }]
                        }
                    ]
                },
                {
                    limitType: MessageLimitTypes.error
                }
            )
        ).toEqual({
            content: ":warning: Embed field 1 value is too long. (1025 / 1024)"
        });

        expect(
            renderer.render(
                {
                    embeds: [
                        {
                            fields: [{ name: "x".repeat(257), value: "Content" }]
                        }
                    ]
                },
                {
                    limitType: MessageLimitTypes.error
                }
            )
        ).toEqual({
            content: ":warning: Embed field 1 name is too long. (257 / 256)"
        });

        expect(
            renderer.render(
                {
                    embeds: [
                        {
                            fields: Array(26).fill({ name: "f", value: "v" })
                        }
                    ]
                },
                {
                    limitType: MessageLimitTypes.error
                }
            )
        ).toEqual({
            content: ":warning: Embed has too many fields. (26 / 25)"
        });

        expect(renderer.getLimits(true, true)).toMatchObject({
            outTrim: [5, 2],
            embedTrim: [20, 2]
        });

        expect(
            renderer.render(
                {
                    content: "plain"
                },
                {
                    limitType: MessageLimitTypes.none
                }
            )
        ).toEqual({
            content: "plain"
        });
    });

    test("routes replies across reply and send helpers while tracking arrays", async () => {
        const handler = createHandler();
        handler.hasReplyTracker = true;
        handler.load();

        const reply = vi.fn(data => defaultReplyValue(data, "direct")),
            send = vi.fn(data => defaultReplyValue(data, "followup"));

        const msg = createDiscordMessage("", { reply, channel: createDiscordChannel({ send }) });

        const replied = await handler.reply(msg, ["one", "two"]);
        expect(reply).toHaveBeenCalledExactlyOnceWith({ content: "one" });
        expect(send).toHaveBeenCalledExactlyOnceWith({ content: "two" });
        expect(handler.getReply(msg, null)).toEqual(replied);

        const errors = await handler.replyWithError(
            msg,
            [new Error("one"), new Error("two")],
            ["reply", "send"],
            ["one", "two"]
        );
        expect(errors.map(out => out.content)).toEqual([
            expect.stringContaining("Encountered exception"),
            expect.stringContaining("Encountered exception")
        ]);
        expect(errors.every(out => out.files.some(file => file.name === "error.js"))).toBe(true);
        handler.unload();
    });

    test("loads and unloads reply tracker and deletes tracked replies", async () => {
        const handler = createHandler();
        handler.hasReplyTracker = true;

        handler.load();

        const clearReplies = vi.spyOn(handler.replyTracker, "clear");

        handler.replyTracker.deleteWithCallback = vi.fn().mockResolvedValueOnce(true);
        await expect(
            handler.delete({
                id: "msg-1"
            })
        ).resolves.toBe(true);

        await handler.unload();

        expect(handler.userTracker).toBeUndefined();
        expect(clearReplies).toHaveBeenCalledTimes(1);

        const untrackedHandler = createHandler();
        untrackedHandler.hasReplyTracker = false;
        expect(
            await untrackedHandler.delete({
                id: "msg-2"
            })
        ).toBe(false);
    });

    test("routes context replies and context errors through reply or edit as needed", async () => {
        const handler = createHandler();
        const msg = {
            id: "msg-1"
        };
        const context = {
            msg,
            processingReplySent: false
        };

        handler.reply = vi.fn().mockResolvedValue("reply");
        handler.editReply = vi.fn().mockResolvedValue("edit");
        handler.replyWithError = vi.fn().mockResolvedValue("reply-error");
        handler.editReplyWithError = vi.fn().mockResolvedValue("edit-error");
        handler.getReply = vi.fn().mockReturnValue(null);

        await expect(handler.contextReply(context, "ok")).resolves.toBe("reply");
        expect(handler.reply).toHaveBeenCalledWith(msg, "ok");

        await expect(handler.contextReplyWithError(context, new Error("boom"), "command", "running")).resolves.toBe(
            "reply-error"
        );
        expect(handler.replyWithError).toHaveBeenCalledWith(msg, expect.any(Error), "command", "running");

        context.processingReplySent = true;
        handler.getReply.mockReturnValue({
            id: "reply-1"
        });

        await expect(handler.contextReply(context, "updated")).resolves.toBe("edit");
        expect(handler.editReply).toHaveBeenCalledWith(msg, "updated");

        await expect(handler.contextReplyWithError(context, new Error("boom"), "command", "running")).resolves.toBe(
            "edit-error"
        );
        expect(handler.editReplyWithError).toHaveBeenCalledWith(msg, expect.any(Error), "command", "running");
    });

    test("guarantees content is cleared to empty string when editing replies without content", async () => {
        const handler = createHandler();
        handler.hasReplyTracker = false;

        const edit = vi.fn().mockResolvedValue("edited");
        handler.getReply = vi.fn().mockReturnValue({ edit });

        await handler.editReply({}, { embeds: [{ title: "test" }] });
        expect(edit).toHaveBeenCalledWith({
            content: "",
            embeds: [expect.any(Object)]
        });
    });

    test("wraps reply failures into error attachments and handles empty-message branches", async () => {
        const handler = createHandler();

        const emptyReply = vi.fn().mockResolvedValueOnce("empty");
        const empty = createDiscordMessage("", { reply: emptyReply });
        await expect(handler.reply(empty, "")).resolves.toBe("empty");

        const emptyObjectReply = vi.fn().mockResolvedValueOnce("empty-object");
        const emptyObject = createDiscordMessage("", { reply: emptyObjectReply });
        await expect(handler.reply(emptyObject, { content: "" })).resolves.toBe("empty-object");

        const replyFunc = vi
            .fn()
            .mockRejectedValueOnce({
                code: RESTJSONErrorCodes.CannotSendAnEmptyMessage
            })
            .mockResolvedValueOnce("fallback");

        const fallback = createDiscordMessage("", { reply: replyFunc });
        await expect(handler.reply(fallback, "ok")).resolves.toBe("fallback");

        const directReply = vi.fn().mockResolvedValueOnce("direct-reply");
        const direct = createDiscordMessage("", { reply: directReply });
        await expect(handler.reply(direct, "  ok  ")).resolves.toBe("direct-reply");
        expect(directReply).toHaveBeenCalledWith({ content: "ok" });

        const directEdit = vi.fn().mockResolvedValueOnce("direct-edit");
        handler.getReply = vi.fn().mockReturnValue({ edit: directEdit });
        await expect(handler.editReply(direct, "  ok  ")).resolves.toBe("direct-edit");
        expect(directEdit).toHaveBeenCalledWith({ content: "ok" });

        const loggerSpy = vi.spyOn(runtime.client.logger, "error");
        const errorReply = vi.fn().mockResolvedValue("sent");
        const result = await handler._replyWithExecError(new Error("boom"), errorReply, "reply", "sending reply");
        expect(result).toBe("sent");
        expect(loggerSpy).toHaveBeenCalled();

        handler._replyWithExecError = vi.fn().mockResolvedValueOnce("reported");
        const genericReply = vi.fn().mockRejectedValueOnce(new Error("explode"));
        const broken = createDiscordMessage("", { reply: genericReply });
        await expect(handler.reply(broken, "ok")).resolves.toBe("reported");

        const directHandler = createHandler();
        const failingErrorReply = vi.fn().mockRejectedValueOnce(new Error("report failed"));
        await expect(
            directHandler._replyWithExecError(new Error("boom"), failingErrorReply, "reply", "sending reply")
        ).resolves.toBeNull();
        expect(loggerSpy).toHaveBeenCalled();
    });

    test("strips pings safely from getter-only Embed instances", () => {
        const getterOnlyEmbed = {
            get title() {
                return "@everyone title";
            },
            get description() {
                return "hello @here";
            },
            toJSON() {
                return {
                    title: this.title,
                    description: this.description
                };
            }
        };

        const renderer = getRenderer();
        const out = renderer.render(
            { content: "@everyone", embeds: [getterOnlyEmbed] },
            { limitType: MessageLimitTypes.none }
        );
        expect(out.embeds[0].title).toBe("\\@everyone title");
        expect(out.embeds[0].description).toBe("hello \\@here");
    });

    test("rate limits users when limit exceeded, bypassing mods", async () => {
        MessageHandler.resetRateLimiter();
        class TestMessageHandler extends MessageHandler {
            static $name = "testMessageHandler";
            execute() {}
        }
        const handler = new TestMessageHandler(true);
        handler.load();
        handler.reply = vi.fn().mockResolvedValue("replied");

        const userMsg = {
            author: { id: "user-123" }
        };

        const RateLimiter = (await import("../../../src/util/misc/RateLimiter.js")).default;
        MessageHandler.rateLimiter = new RateLimiter(2, 5000);

        expect(await handler.checkRateLimit(userMsg)).toBe(false);
        expect(await handler.checkRateLimit(userMsg)).toBe(false);
        expect(await handler.checkRateLimit(userMsg)).toBe(true);
        expect(handler.reply).toHaveBeenCalledTimes(1);
        const [target, warning] = handler.reply.mock.calls[0];
        expect(target).toBe(userMsg);
        expect(getRenderer().render(warning, { limitType: MessageLimitTypes.none }).content).toContain("slow down");

        runtime.client.permManager.enabled = true;
        vi.spyOn(runtime.client.permManager, "maxLevel").mockResolvedValue(5);
        const modMsg = {
            author: { id: "mod-456" }
        };
        expect(await handler.checkRateLimit(modMsg)).toBe(false);
        expect(await handler.checkRateLimit(modMsg)).toBe(false);
        expect(await handler.checkRateLimit(modMsg)).toBe(false);

        runtime.client.permManager.enabled = false;
        runtime.client.permManager.isOwner = id => id === "owner-789";
        expect(await handler.checkRateLimit(userMsg)).toBe(true);
        expect(await handler.checkRateLimit({ author: { id: "owner-789" } })).toBe(false);

        await handler.unload();
        expect(handler.rateLimiter.getRemaining("user-123")).toBe(2);

        MessageHandler.resetRateLimiter();
    });

    test("supports cancellation via AbortSignal and cleans up aborted in-flight replies", async () => {
        class TestMessageHandler extends MessageHandler {
            static $name = "testMessageHandler";
            execute() {}
        }

        const handler = new TestMessageHandler(true, true);
        handler.load();

        const controller = new AbortController();
        controller.abort();

        const dummyMsg = {
            id: "msg-1",
            reply: vi.fn()
        };

        const res1 = await handler.reply(dummyMsg, "Hello", { signal: controller.signal });

        expect(res1).toBeNull();
        expect(dummyMsg.reply).not.toHaveBeenCalled();
        expect(handler.getReply(dummyMsg)).toBeNull();

        const deleteSpy = vi.fn(async () => undefined);

        let resolveReply;

        const slowMsg = {
            id: "msg-2",
            reply: vi.fn(
                () =>
                    new Promise(resolve => {
                        resolveReply = () =>
                            resolve({
                                id: "reply-slow",
                                delete: deleteSpy
                            });
                    })
            )
        };

        const activeController = new AbortController();

        const replyPromise = handler.reply(slowMsg, "In flight", {
            signal: activeController.signal,
            deleteOnAbort: true
        });

        activeController.abort();
        const res2 = await replyPromise;

        expect(res2).toBeNull();
        expect(handler.getReply(slowMsg)).toBeNull();

        resolveReply();
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(deleteSpy).toHaveBeenCalled();
        await handler.unload();
    });

    test("enforces maxFileSize on intended files and overflow files without excess allocation", () => {
        const renderer = getRenderer();
        renderer.setLimits({ maxFileSize: 20 });

        const oversizedIntended = renderer.render(
            {
                content: "small",
                files: [{ attachment: Buffer.alloc(25) }]
            },
            {
                limitType: MessageLimitTypes.none
            }
        );

        expect(oversizedIntended.content).toContain("Cannot send response over **20 B**. (25 B / 20 B)");
        expect(oversizedIntended.files).toBeUndefined();

        const validIntended = renderer.render(
            {
                content: "small",
                files: [{ attachment: Buffer.alloc(10) }]
            },
            {
                limitType: MessageLimitTypes.none
            }
        );

        expect(validIntended.files).toHaveLength(1);

        const oversizedOverflow = renderer.render(
            {
                content: "a".repeat(30)
            },
            {
                limitType: MessageLimitTypes.file
            }
        );

        expect(oversizedOverflow.content).toContain("Cannot send response over **20 B**. (30 B / 20 B)");
        expect(oversizedOverflow.files).toBeUndefined();

        const validOverflow = renderer.render(
            {
                content: "a".repeat(10)
            },
            {
                limitType: MessageLimitTypes.file
            }
        );

        expect(validOverflow.files).toHaveLength(1);

        const oversizedEmbed = renderer.render(
            {
                embeds: [
                    {
                        description: "a".repeat(30)
                    }
                ]
            },
            {
                limitType: MessageLimitTypes.file
            }
        );

        expect(oversizedEmbed.content).toContain("Cannot send response over **20 B**");
        expect(oversizedEmbed.files).toBeUndefined();
    });

    test("setLimits reads from limits first, then config, and retains existing values", () => {
        const renderer = getRenderer();

        renderer.setLimits({
            outCharLimit: 123,
            maxFileSize: 456
        });

        expect(renderer.getLimits().out).toEqual([123, 2]);
        expect(renderer.render({ files: [Buffer.alloc(457)] }).content).toContain("456 B");
    });

    test("appends the overflow file without mutating or copying caller attachments", () => {
        const renderer = getRenderer();
        renderer.setLimits({ maxFileSize: 32 });

        const bytes = Buffer.from("existing");
        const files = Object.freeze([{ name: "existing.txt", attachment: bytes }]);
        const input = Object.freeze({ content: "overflow text", files });

        const out = renderer.render(input, { limitType: MessageLimitTypes.file });

        expect(out.files.map(file => file.name)).toEqual(["existing.txt", "message.txt"]);
        expect(out.files[0].attachment).toBe(bytes);
        expect(input.files).toBe(files);
        expect(input.files).toHaveLength(1);
    });

    test("enforces aggregate embed size after assembling a typed view", async () => {
        const ReplyView = (await import("../../../src/structures/views/ReplyView.js")).default;
        const EmbedComponent = (await import("../../../src/structures/components/EmbedComponent.js")).default;
        const renderer = getRenderer();

        const embeds = Array.from({ length: 3 }, () => Object.freeze({ description: "x".repeat(2100) }));
        const view = new ReplyView(embeds.map(embed => new EmbedComponent(embed)));
        const options = { limitType: MessageLimitTypes.none };

        const result = renderer.render(view, options);
        expect(result).toEqual(renderer.render({ embeds }, options));
        expect(result.content).toContain("6300 / 6000");
    });

    test("trims fields to Discord limits even when they fit the configured body budget", () => {
        const renderer = getRenderer();
        renderer.setLimits({ embedCharLimit: DiscordUtil.embedCharLimit, embedLineLimit: 6 });

        const field = Object.freeze({ name: "Detail", value: "x".repeat(1200) });
        const result = renderer.render({ embeds: [{ fields: [field] }] }, { limitType: MessageLimitTypes.trim });

        const [embed] = result.embeds;
        expect(DiscordUtil.embedComponentsOverSizeLimit(embed)).toBe(false);
        const [trimmed] = embed.fields;
        expect(trimmed.value).toHaveLength(DiscordUtil.embedLimits.fieldValue);
        expect(field.value).toHaveLength(1200);
    });

    test("rejects duplicated and foreign action IDs in assembled controls", async () => {
        const ReplyView = (await import("../../../src/structures/views/ReplyView.js")).default;
        const ButtonComponent = (await import("../../../src/structures/components/ButtonComponent.js")).default;
        const ControlRowComponent = (await import("../../../src/structures/components/ControlRowComponent.js")).default;
        const renderer = runtime.client.replyDelivery.renderer;

        const button = new ButtonComponent({ id: "page:next:owned", label: "Next" });
        const row = new ControlRowComponent([button]);

        expect(() => renderer.render(new ReplyView([row, row]))).toThrow("more than once");
        expect(() => renderer.render(new ReplyView([row]), { session: { id: "other" } })).toThrow(
            "belong to its view session"
        );
    });

    test("keeps a binary range and link shallow until delivery, then bounds the linked upload", async () => {
        const server = await createHttpStubServer({
            "/small.bin": () => Buffer.from([1, 2, 3]),
            "/declared.bin": () => ({ headers: { "content-length": "16" }, body: Buffer.alloc(16) }),
            "/chunked.bin": request => {
                request.res.write(Buffer.alloc(8));
                request.res.end(Buffer.alloc(8));
            }
        });

        try {
            const ReplyView = (await import("../../../src/structures/views/ReplyView.js")).default;
            const AttachmentComponent = (await import("../../../src/structures/components/AttachmentComponent.js"))
                .default;
            const delivery = runtime.client.replyDelivery;
            delivery.renderer.setLimits({ maxFileSize: 10 });

            const backing = new Uint8Array([0, 7, 8, 0]);
            const range = backing.subarray(1, 3);
            const binary = new AttachmentComponent(range, "range.bin");

            const link = new AttachmentComponent(new URL("/small.bin", server.url), "download.bin");
            expect(() => new AttachmentComponent("https://", "invalid.bin")).toThrow("HTTP link");
            const view = new ReplyView([binary, link]);
            const prepared = delivery.renderer.render(view);
            const [local, pending] = prepared.files;

            expect(local.attachment.buffer).toBe(backing.buffer);
            expect(local.attachment.byteOffset).toBe(range.byteOffset);
            expect(pending.attachment).toBe(`${server.url}/small.bin`);
            expect(server.state.requests).toEqual([]);

            const recipient = { send: vi.fn(defaultReplyValue) };
            const delivered = await delivery.sendTo(recipient, view);
            const [uploaded, downloaded] = delivered.files;
            expect(uploaded.attachment).toBe(local.attachment);
            expect(downloaded.attachment).toEqual(Buffer.from([1, 2, 3]));

            for (const path of ["/declared.bin", "/chunked.bin"]) {
                const oversized = new AttachmentComponent(new URL(path, server.url), "big.bin");
                const warning = await delivery.sendTo(recipient, new ReplyView([binary, oversized]));
                expect(warning.content).toContain("Cannot send response over **10 B**");
                expect(warning.files).toEqual([]);
            }

            expect(server.state.requests.map(request => request.pathname)).toEqual([
                "/small.bin",
                "/declared.bin",
                "/chunked.bin"
            ]);
        } finally {
            await server.close();
        }
    });

    test("assembles stream attachments and closes the source at the upload limit", async () => {
        const renderer = runtime.client.replyDelivery.renderer;
        renderer.setLimits({ maxFileSize: 10 });

        let closed = false;

        async function* source() {
            try {
                yield "😀";
                yield Buffer.from([1, 2, 3]);
            } finally {
                closed = true;
            }
        }

        const prepared = await renderer.prepare({ files: [{ attachment: source(), name: "mixed.bin" }] });
        const data = prepared.files[0].attachment;

        expect(data).toEqual(Buffer.from([240, 159, 152, 128, 1, 2, 3]));
        expect(data.buffer.resizable).toBe(true);
        expect(data.buffer.byteLength).toBe(data.length);
        expect(closed).toBe(true);

        closed = false;
        renderer.setLimits({ maxFileSize: 5 });

        const oversized = await renderer.prepare({ files: [{ attachment: source(), name: "mixed.bin" }] });
        expect(oversized.content).toContain("Cannot send response over **5 B**");
        expect(closed).toBe(true);
    });

    test("resolves a deferred stream and its filename only when preparing the upload", async () => {
        const renderer = runtime.client.replyDelivery.renderer,
            controller = new AbortController();

        async function* source() {
            yield "prepared";
        }

        const open = vi.fn(() => ({ stream: source(), name: "ready.txt" }));
        const reply = { files: [{ attachment: open, name: "pending.txt" }] };

        expect(renderer.render(reply).files[0].attachment).toBe(open);
        expect(open).not.toHaveBeenCalled();

        const prepared = await renderer.prepare(reply, { signal: controller.signal });
        expect(open).toHaveBeenCalledExactlyOnceWith(controller.signal);
        expect(prepared.files[0]).toMatchObject({
            attachment: Buffer.from("prepared"),
            name: "ready.txt"
        });

        await expect(
            renderer.prepare({ files: [{ attachment: () => ({ stream: null, name: "bad.txt" }), name: "bad.txt" }] })
        ).rejects.toThrow("Invalid attachment source");

        renderer.setLimits({ maxFileSize: 4 });
        const secondOpen = vi.fn(() => ({ stream: source(), name: "second.txt" }));
        const capped = await renderer.prepare({
            files: [
                { attachment: Buffer.from("12345"), name: "first.bin" },
                { attachment: secondOpen, name: "second.txt" }
            ]
        });
        expect(secondOpen).not.toHaveBeenCalled();
        expect(capped.content).toContain("Cannot send response over **4 B**");

        renderer.setLimits({ maxFileSize: 100 });
        async function* manyChunks() {
            yield Buffer.from("aa");
            yield "bbb";
            yield Buffer.from("cccc");
            yield "ddddd";
        }
        const grown = await renderer.prepare({ files: [{ attachment: manyChunks(), name: "grown.txt" }] });
        const grownData = grown.files[0].attachment;
        expect(grownData.toString()).toBe("aabbbccccddddd");
        expect(grownData.buffer.byteLength).toBe(grownData.length);
    });

    test("runs beforeSend after the abort check and immediately before delivery", () => {
        const delivery = runtime.client.replyDelivery;
        const controller = new AbortController();
        const order = [];
        const options = { signal: controller.signal, beforeSend: () => order.push("register") };
        const send = payload => order.push(payload);

        delivery.dispatch(send, "send", options);
        controller.abort();
        expect(() => delivery.dispatch(send, "cancelled", options)).toThrow(controller.signal.reason);
        expect(order).toEqual(["register", "send"]);
    });

    test("returns actual interaction messages and sends a batch in order after deferral", async () => {
        const { fmt, bold } = await import("../../../src/structures/text/format.js");
        const delivery = runtime.client.replyDelivery;
        const interaction = createDiscordInteraction("page:next:batch");
        await interaction.deferReply({ ephemeral: true });

        const first = fmt`${bold("one_")}`;
        const messages = await delivery.replyToInteraction(interaction, [first, "two"], { ephemeral: true });
        expect(messages.map(msg => msg.content)).toEqual(["**one\\_**", "two"]);
        expect(interaction.calls.map(([type]) => type)).toEqual(["deferReply", "editReply", "followUp"]);
        expect(interaction.calls[2][1].ephemeral).toBe(true);
        await expect(delivery.updateInteraction(interaction, ["a", "b"])).rejects.toThrow("accepts one message");

        const immediate = createDiscordInteraction("page:next:initial");
        const reply = await delivery.replyToInteraction(immediate, "bound", { fetchMessage: true });
        expect(reply).toBe(await immediate.fetchReply());
        expect(reply.content).toBe("bound");

        const fresh = createDiscordInteraction("page:next:fresh");
        const batch = await delivery.replyToInteraction(fresh, ["first", "last"]);
        expect(batch[0]).toBe(await fresh.fetchReply());
        expect(batch.map(msg => msg.content)).toEqual(["first", "last"]);
    });
});
