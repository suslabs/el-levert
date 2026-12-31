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

function createHandler(track = false) {
    class TestHandler extends MessageHandler {
        static $name = "testHandler";

        execute() {}
    }

    const handler = new TestHandler(true, track);
    return handler;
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

        expect(out.content).toBe("@h...");
        expect(out.embeds[0].author.name).toBe("\\@everyone");
        expect(out.embeds[0].title).toBe("\\@everyone");
        expect(out.embeds[0].footer).toBeUndefined();
        expect(DiscordUtil.embedComponentsOverSizeLimit(out.embeds[0], { total: 20, totalLines: 2 })).toBe(false);

        const escapedChrome = renderer.render(
            {
                embeds: [
                    {
                        title: "@everyone",
                        footer: { text: "@here" },
                        author: { name: "@everyone" }
                    }
                ]
            },
            { limitType: MessageLimitTypes.none }
        );
        expect(escapedChrome.embeds[0].title).toContain("\\@everyone");
        expect(escapedChrome.embeds[0].footer.text).toContain("\\@here");
        expect(escapedChrome.embeds[0].author.name).toContain("\\@everyone");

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

        expect(renderer.getLimits(true)).toMatchObject({
            content: { chars: 5, lines: 2 },
            embed: { chars: 20, lines: 2 }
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
        const handler = createHandler(true);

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

    test("editReplyWithError unwraps arrays by editing the first error and replying with the rest", async () => {
        const handler = createHandler(true);
        const reply = vi.fn(async data => ({ id: "overflow", ...data }));
        const send = vi.fn(async data => ({ id: "overflow-2", ...data }));
        const edit = vi.fn(async data => ({ id: "edited", ...data }));
        const msg = createDiscordMessage("request", { reply, channel: { send } });

        handler.replyTracker.addReply(msg, { id: "original", edit });

        const edited = await handler.editReplyWithError(
            msg,
            [new Error("first"), new Error("second")],
            ["edit", "reply"],
            ["first op", "second op"]
        );

        expect(edited.id).toBe("edited");
        expect(edit).toHaveBeenCalledTimes(1);
        expect(edit.mock.calls[0][0].content).toContain("first op");
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][0].content).toContain("second op");
        expect(reply).not.toHaveBeenCalled();
        handler.unload();
    });

    test("loads and unloads reply tracker and deletes tracked replies", async () => {
        const handler = createHandler(true);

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

        const freshTracked = createHandler(true);
        expect(freshTracked.hasReplyTracker).toBe(true);
        expect(freshTracked.replyTracker.enableTracking).toBe(true);
        const clearFresh = vi.spyOn(freshTracked.replyTracker, "clear");
        await freshTracked.unload();
        expect(clearFresh).toHaveBeenCalledOnce();

        const untrackedHandler = createHandler();
        expect(untrackedHandler.hasReplyTracker).toBe(false);
        expect(untrackedHandler.replyTracker.enableTracking).toBe(false);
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
        const CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;
        const context = new CommandContext({
            message: msg,
            processingReplySent: false
        });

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

        await expect(handler.contextEdit(context, "edited")).resolves.toBe("edit");
        expect(handler.editReply).toHaveBeenLastCalledWith(msg, "edited");
    });

    test("keeps shared rate limiter alive until the last handler owner unloads", async () => {
        MessageHandler.resetRateLimiter();

        class FirstHandler extends MessageHandler {
            static $name = "firstHandler";
            execute() {}
        }

        class SecondHandler extends MessageHandler {
            static $name = "secondHandler";
            execute() {}
        }

        const RateLimiter = (await import("../../../src/util/misc/RateLimiter.js")).default;
        const limiter = new RateLimiter(1, 5000);
        MessageHandler.rateLimiter = limiter;

        const first = new FirstHandler(true);
        const second = new SecondHandler(true);
        first.load();
        second.load();

        expect(limiter.check("shared-user")).toBe(true);
        expect(limiter.check("shared-user")).toBe(false);

        second.unload();
        expect(MessageHandler.rateLimiter).toBe(limiter);
        expect(limiter.check("shared-user")).toBe(false);

        first.unload();
        expect(MessageHandler.rateLimiter).not.toBe(limiter);
        MessageHandler.resetRateLimiter();
    });

    test("clears prior message fields by default on edit and supports clear: false for partial edits", async () => {
        const handler = createHandler(true);
        const msg = createDiscordMessage("request");
        const reply = { id: "original", edit: vi.fn(async () => reply) };
        handler.replyTracker.addReply(msg, reply);

        await handler.editReply(msg, { embeds: [{ title: "test" }] });
        expect(reply.edit).toHaveBeenCalledWith({
            content: "",
            embeds: [expect.any(Object)],
            attachments: [],
            components: []
        });

        await handler.editReply(msg, { embeds: [{ title: "partial" }] }, { clear: false });
        expect(reply.edit).toHaveBeenLastCalledWith({
            embeds: [expect.any(Object)]
        });
        handler.unload();
    });

    test("preserves formatted actions when reporting a failed error edit", async () => {
        const { fmt, bold } = await import("../../../src/structures/text/format.js");
        const handler = createHandler(true);
        const msg = createDiscordMessage("request");
        const edit = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce({ id: "edited" });
        handler.replyTracker.addReply(msg, { id: "original", edit });

        const action = fmt`executing command ${bold("demo")}`;
        await handler.editReplyWithError(msg, new Error("boom"), "command", action);

        expect(edit.mock.calls[1][0].content).toContain("executing command **demo**:");
        expect(handler.getReply(msg).id).toBe("edited");
        handler.unload();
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

        const tracked = createHandler(true);
        const edited = { id: "direct-edit" };
        const directEdit = vi.fn().mockResolvedValueOnce(edited);
        tracked.replyTracker.addReply(direct, { id: "direct", edit: directEdit });
        await expect(tracked.editReply(direct, "  ok  ")).resolves.toBe(edited);
        expect(directEdit).toHaveBeenCalledWith({
            content: "ok",
            embeds: [],
            attachments: [],
            components: []
        });

        tracked.unload();

        const loggerSpy = vi.spyOn(runtime.client.logger, "error");
        const genericReply = vi.fn().mockRejectedValueOnce(new Error("explode")).mockResolvedValueOnce("reported");
        const broken = createDiscordMessage("", { reply: genericReply });
        await expect(handler.reply(broken, "ok")).resolves.toBe("reported");
        expect(loggerSpy).toHaveBeenCalled();
        expect(genericReply).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                content: expect.stringContaining("Encountered exception"),
                files: [expect.any(Object)]
            })
        );

        const failingReport = vi.fn().mockRejectedValue(new Error("report failed"));
        const doublyBroken = createDiscordMessage("", { reply: failingReport });
        await expect(handler.reply(doublyBroken, "ok")).resolves.toBeNull();
        expect(failingReport).toHaveBeenCalledTimes(2);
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
        const customLimiter = new RateLimiter(2, 5000);
        MessageHandler.rateLimiter = customLimiter;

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
        runtime.client.permManager.owner = "owner-789";
        expect(await handler.checkRateLimit(userMsg)).toBe(true);
        expect(await handler.checkRateLimit({ author: { id: "owner-789" } })).toBe(false);

        const existingReply = { id: "reply-1" };
        handler.getReply = vi.fn().mockReturnValue(existingReply);
        handler.editReply = vi.fn().mockResolvedValue(existingReply);
        expect(await handler.checkRateLimit(userMsg)).toBe(true);
        expect(handler.editReply).toHaveBeenCalledWith(userMsg, expect.anything(), { replyOnMissing: true });
        expect(handler.reply).toHaveBeenCalledTimes(2);

        await handler.unload();
        expect(MessageHandler.rateLimiter).not.toBe(customLimiter);
        expect(handler.rateLimiter.getCount("user-123")).toBe(0);

        MessageHandler.resetRateLimiter();
    });

    test("empty edits leave tracked replies alone and a failed replacement removes only the missing slot", async () => {
        const handler = createHandler(true);
        const first = { id: "first", edit: vi.fn() };
        const missing = { id: "second", edit: vi.fn().mockRejectedValue({ code: RESTJSONErrorCodes.UnknownMessage }) };
        const send = vi.fn().mockRejectedValue(new TypeError("channel unavailable"));
        const msg = createDiscordMessage("request", { channel: createDiscordChannel({ send }) });
        handler.replyTracker.addReply(msg, [first, missing]);

        await expect(handler.editReply(msg, [])).resolves.toBeNull();
        expect(first.edit).not.toHaveBeenCalled();

        const options = Object.freeze({ replyOnMissing: true, clear: true });
        await expect(handler.editReply(msg, "retry", options, 1)).resolves.toBeNull();
        expect(send).toHaveBeenNthCalledWith(1, { content: "retry" });
        expect(handler.getReply(msg, null)).toEqual([first]);
        handler.unload();
    });

    test("handles deleted tracked replies on edit and clears stale fields on error edits", async () => {
        class TestMessageHandler extends MessageHandler {
            static $name = "testMessageHandler";
            execute() {}
        }

        const handler = new TestMessageHandler(true, true);
        handler.load();

        const unknownMsgErr = Object.assign(new Error("Unknown Message"), {
            code: RESTJSONErrorCodes.UnknownMessage
        });

        const deadReply = {
            id: "dead-1",
            edit: vi.fn().mockRejectedValue(unknownMsgErr)
        };

        const msg1 = createDiscordMessage("hello", {
            id: "msg-dead-1",
            reply: vi.fn().mockResolvedValueOnce(deadReply)
        });

        await handler.reply(msg1, "initial");
        await expect(handler.editReply(msg1, "updated")).resolves.toBeNull();
        expect(deadReply.edit).toHaveBeenCalledTimes(1);
        expect(handler.getReply(msg1)).toBeNull();

        const deadReply2 = {
            id: "dead-2",
            edit: vi.fn().mockRejectedValue(unknownMsgErr)
        };
        const freshReply = {
            id: "fresh-2",
            edit: vi.fn()
        };

        const msg2 = createDiscordMessage("hello", {
            id: "msg-dead-2",
            reply: vi.fn().mockResolvedValueOnce(deadReply2).mockResolvedValueOnce(freshReply)
        });

        await handler.reply(msg2, "initial");
        await expect(handler.editReply(msg2, "updated", { replyOnMissing: true })).resolves.toBe(freshReply);
        expect(deadReply2.edit).toHaveBeenCalledTimes(1);
        expect(msg2.reply).toHaveBeenNthCalledWith(2, { content: "updated" });
        expect(handler.getReply(msg2)).toBe(freshReply);

        const slot0 = { id: "slot-0", edit: vi.fn().mockResolvedValue({ id: "slot-0" }) };
        const slot1Dead = { id: "slot-1", edit: vi.fn().mockRejectedValue(unknownMsgErr) };
        const slot1Fresh = { id: "slot-1-new", edit: vi.fn() };
        const msgSlot = createDiscordMessage("hello", {
            id: "msg-slot",
            channel: {
                id: "channel-1",
                send: vi.fn().mockResolvedValueOnce(slot1Dead).mockResolvedValueOnce(slot1Fresh)
            },
            reply: vi.fn().mockResolvedValueOnce(slot0)
        });

        await handler.reply(msgSlot, ["first", "second"]);
        await expect(handler.editReply(msgSlot, "second-updated", { replyOnMissing: true }, 1)).resolves.toBe(
            slot1Fresh
        );
        expect(handler.getReply(msgSlot, 0)).toBe(slot0);
        expect(handler.getReply(msgSlot, 1)).toBe(slot1Fresh);

        const noPriorMsg = createDiscordMessage("hello", {
            id: "msg-no-prior",
            reply: vi.fn().mockResolvedValueOnce({ id: "new-1" })
        });

        await handler.editReply(noPriorMsg, { embeds: [{ title: "fresh" }] });
        expect(noPriorMsg.reply).toHaveBeenCalledWith({ embeds: [{ title: "fresh" }] });

        const embedReply = {
            id: "embed-1",
            edit: vi.fn(async data => ({ id: "embed-1", ...data }))
        };
        const msg3 = createDiscordMessage("hello", {
            id: "msg-err-clear",
            reply: vi.fn().mockResolvedValueOnce(embedReply)
        });

        await handler.reply(msg3, { embeds: [{ title: "old" }] });
        await handler.editReplyWithError(msg3, new Error("boom"), "sed", "generating sed");
        expect(embedReply.edit).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("Encountered exception"),
                embeds: [],
                attachments: [],
                components: [],
                files: [expect.any(Object)]
            })
        );

        const missingErrReply = {
            id: "err-dead",
            edit: vi.fn().mockRejectedValue(unknownMsgErr)
        };
        const freshErrReply = { id: "err-fresh", edit: vi.fn() };
        const msg4 = createDiscordMessage("hello", {
            id: "msg-err-missing",
            reply: vi.fn().mockResolvedValueOnce(missingErrReply).mockResolvedValueOnce(freshErrReply)
        });

        await handler.reply(msg4, { embeds: [{ title: "old" }] });
        await expect(
            handler.editReplyWithError(msg4, new Error("boom"), "sed", "generating sed", { replyOnMissing: true })
        ).resolves.toBe(freshErrReply);
        expect(msg4.reply).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                content: expect.stringContaining("Encountered exception"),
                files: [expect.any(Object)]
            })
        );
        expect(msg4.reply.mock.calls[1][0].embeds).toBeUndefined();
        expect(handler.getReply(msg4)).toBe(freshErrReply);

        const editFailErr = new Error("forbidden");
        const failingEditReply = {
            id: "fail-edit",
            edit: vi.fn().mockRejectedValueOnce(editFailErr).mockResolvedValueOnce({ id: "fail-edit" })
        };
        const msg5 = createDiscordMessage("hello", {
            id: "msg-edit-fail",
            reply: vi.fn().mockResolvedValueOnce(failingEditReply)
        });

        await handler.reply(msg5, { embeds: [{ title: "old" }] });
        await expect(handler.editReply(msg5, "updated")).resolves.toEqual({ id: "fail-edit" });
        expect(failingEditReply.edit).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                content: expect.stringContaining("Encountered exception"),
                embeds: [],
                attachments: [],
                components: [],
                files: [expect.any(Object)]
            })
        );

        const emptyEditErr = { code: RESTJSONErrorCodes.CannotSendAnEmptyMessage };
        const emptyFallbackErr = new Error("fallback failed");
        const emptyEditReply = {
            id: "empty-edit",
            edit: vi
                .fn()
                .mockRejectedValueOnce(emptyEditErr)
                .mockRejectedValueOnce(emptyFallbackErr)
                .mockResolvedValueOnce({ id: "empty-edit" })
        };
        const msg6 = createDiscordMessage("hello", {
            id: "msg-empty-edit-fail",
            reply: vi.fn().mockResolvedValueOnce(emptyEditReply)
        });

        await handler.reply(msg6, "initial");
        await expect(handler.editReply(msg6, "updated")).resolves.toEqual({ id: "empty-edit" });
        expect(emptyEditReply.edit).toHaveBeenNthCalledWith(2, {
            content: " ",
            embeds: [],
            attachments: [],
            components: []
        });
        expect(emptyEditReply.edit).toHaveBeenNthCalledWith(
            3,
            expect.objectContaining({
                content: expect.stringContaining("Encountered exception"),
                embeds: [],
                attachments: [],
                components: [],
                files: [expect.any(Object)]
            })
        );

        const patchReply = {
            id: "patch-edit",
            edit: vi.fn().mockResolvedValueOnce({ id: "patch-edit" })
        };
        const patchMsg = createDiscordMessage("hello", {
            id: "msg-patch-edit",
            reply: vi.fn().mockResolvedValueOnce(patchReply)
        });
        await handler.reply(patchMsg, { embeds: [{ title: "keep" }] });
        await handler.editReply(patchMsg, "patched", { clear: false });
        expect(patchReply.edit).toHaveBeenCalledWith({ content: "patched" });

        const noPriorErrMsg = createDiscordMessage("hello", {
            id: "msg-no-prior-err",
            reply: vi.fn().mockResolvedValueOnce({ id: "err-new" })
        });
        const replyWithErrorSpy = vi.spyOn(handler, "replyWithError");

        await handler.editReplyWithError(noPriorErrMsg, new Error("boom"), "sed", "generating sed", {
            limitType: MessageLimitTypes.trim,
            replyOnMissing: true
        });
        expect(replyWithErrorSpy).toHaveBeenCalledWith(noPriorErrMsg, expect.any(Error), "sed", "generating sed", {
            limitType: MessageLimitTypes.trim,
            replyOnMissing: true
        });
        replyWithErrorSpy.mockRestore();

        const emptyOnceErr = { code: RESTJSONErrorCodes.CannotSendAnEmptyMessage };
        const doubleEmptyReply = vi.fn().mockRejectedValue(emptyOnceErr);
        const doubleEmptyMsg = createDiscordMessage("hello", {
            id: "msg-double-empty",
            reply: doubleEmptyReply
        });
        await expect(handler.reply(doubleEmptyMsg, "")).resolves.toBeNull();
        expect(doubleEmptyReply).toHaveBeenCalledTimes(2);

        const abortDeleteSpy = vi.fn(async () => undefined);
        let resolveAbortEdit;
        const trackedAbortReply = {
            id: "edit-abort-1",
            edit: vi.fn(
                () =>
                    new Promise(resolve => {
                        resolveAbortEdit = () => resolve({ id: "edit-abort-1", delete: abortDeleteSpy });
                    })
            ),
            delete: abortDeleteSpy
        };
        const abortMsg = createDiscordMessage("hello", {
            id: "msg-edit-abort",
            reply: vi.fn().mockResolvedValueOnce(trackedAbortReply)
        });

        await handler.reply(abortMsg, "initial");
        const editAbortController = new AbortController();
        const abortEditPromise = handler.editReply(abortMsg, "updated", {
            signal: editAbortController.signal,
            deleteOnAbort: true
        });

        editAbortController.abort();
        await expect(abortEditPromise).resolves.toBeNull();

        resolveAbortEdit();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(abortDeleteSpy).not.toHaveBeenCalled();
        expect(handler.getReply(abortMsg)).toBe(trackedAbortReply);

        const missingDeleteSpy = vi.fn(async () => undefined);
        let resolveMissingSend;
        const missingAbortReply = {
            id: "missing-abort-1",
            edit: vi.fn().mockRejectedValue(unknownMsgErr)
        };
        const missingAbortMsg = createDiscordMessage("hello", {
            id: "msg-missing-abort",
            reply: vi
                .fn()
                .mockResolvedValueOnce(missingAbortReply)
                .mockImplementationOnce(
                    () =>
                        new Promise(resolve => {
                            resolveMissingSend = () => resolve({ id: "replacement-1", delete: missingDeleteSpy });
                        })
                )
        });

        await handler.reply(missingAbortMsg, "initial");
        const missingAbortController = new AbortController();
        const missingAbortPromise = handler.editReply(missingAbortMsg, "updated", {
            signal: missingAbortController.signal,
            deleteOnAbort: true,
            replyOnMissing: true
        });

        await new Promise(resolve => setTimeout(resolve, 10));
        missingAbortController.abort();
        await expect(missingAbortPromise).resolves.toBeNull();

        resolveMissingSend();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(missingDeleteSpy).toHaveBeenCalledTimes(1);

        const arrayEditReply = {
            id: "arr-edit-1",
            edit: vi.fn().mockRejectedValue(unknownMsgErr)
        };
        const arrayEditMsg = createDiscordMessage("hello", {
            id: "msg-arr-edit",
            channel: { id: "channel-1", send: vi.fn() },
            reply: vi.fn().mockResolvedValueOnce(arrayEditReply)
        });

        await handler.reply(arrayEditMsg, "initial");
        await expect(handler.editReply(arrayEditMsg, ["first", "second"])).resolves.toBeNull();
        expect(arrayEditMsg.channel.send).not.toHaveBeenCalled();

        await handler.unload();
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

        expect(renderer.getLimits().content).toEqual({ chars: 123, lines: 2 });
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

        const CommandContext = (await import("../../../src/structures/command/context/CommandContext.js")).default;
        const ComponentSession = (await import("../../../src/structures/interaction/ComponentSession.js")).default;
        const otherSession = new ComponentSession(new CommandContext({ author: { id: "owner" } }), {
            id: "other",
            timeout: 0
        });

        expect(() => renderer.render(new ReplyView([row, row]))).toThrow("more than once");
        expect(() => renderer.render(new ReplyView([row]), { session: otherSession })).toThrow(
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
