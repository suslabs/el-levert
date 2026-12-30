import { Client, MessagePayload, RESTJSONErrorCodes } from "discord.js";
import { describe, expect, test, vi } from "vitest";

import DiscordReplyRenderer from "../../../src/client/reply/DiscordReplyRenderer.js";
import DiscordReplySender from "../../../src/client/reply/DiscordReplySender.js";
import EmbedDescription from "../../../src/client/reply/EmbedDescription.js";
import MessageLimitTypes from "../../../src/client/reply/MessageLimitTypes.js";
import TextAttachment from "../../../src/client/reply/TextAttachment.js";
import AttachmentComponent from "../../../src/structures/components/AttachmentComponent.js";
import ContentComponent from "../../../src/structures/components/ContentComponent.js";
import CommandContext from "../../../src/structures/command/context/CommandContext.js";
import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import ReplyView from "../../../src/structures/views/ReplyView.js";

import { createDiscordUser } from "../../helpers/discordStubs.js";

import Util from "../../../src/util/Util.js";

import HandlerError from "../../../src/errors/HandlerError.js";

function createSender() {
    return new DiscordReplySender({
        outCharLimit: 2000,
        embedCharLimit: 4096
    });
}

describe("DiscordReplyRenderer", () => {
    test("clear composes an existing view with additional parts and independent defaults", () => {
        const renderer = createSender().renderer;
        const body = ReplyView.compose("first");
        const view = ReplyView.clear(body, new ContentComponent("second"));

        expect(renderer.render(view)).toEqual({
            content: "first\nsecond",
            embeds: [],
            attachments: [],
            components: []
        });
        expect(body.parts).toHaveLength(1);
        expect(view.parts[0].render().attachments).not.toBe(ReplyView.emptyFields.attachments);
    });

    test("identifies empty payloads and clears omitted fields when clear is true", () => {
        expect(DiscordReplyRenderer.isEmptyPayload("")).toBe(true);
        expect(DiscordReplyRenderer.isEmptyPayload({ content: "" })).toBe(true);
        expect(DiscordReplyRenderer.isEmptyPayload({ content: "hi" })).toBe(false);
        expect(DiscordReplyRenderer.isEmptyPayload({ content: "", embeds: [] })).toBe(false);

        const renderer = new DiscordReplyRenderer({
            outCharLimit: 2000,
            embedCharLimit: 4096
        });

        expect(renderer.render({ embeds: [{ title: "test" }] })).toEqual({
            embeds: [expect.objectContaining({ title: "test" })]
        });
        expect(renderer.render({ embeds: [{ title: "test" }] }, { clear: true })).toEqual({
            content: "",
            embeds: [expect.objectContaining({ title: "test" })],
            attachments: [],
            components: []
        });
        expect(renderer.render("  ok  ", { clear: true })).toEqual({
            content: "ok",
            embeds: [],
            attachments: [],
            components: []
        });
    });

    test("escapes mass mentions before trimming EmbedDescription suffixes and enforces aggregate budget", () => {
        const renderer = new DiscordReplyRenderer({
            outCharLimit: 2000,
            embedCharLimit: 4096,
            embedLineLimit: 10
        });

        const suffix = "[Link](https://example.com)";
        const desc = new EmbedDescription(`${"@everyone ".repeat(500)}\n${"line\n".repeat(20)}`, suffix, {
            fallback: "\u200b"
        });

        const embed = {
            author: { name: "A".repeat(256) },
            footer: { text: "F".repeat(2048) },
            description: desc
        };

        const rendered = renderer.render(
            { embeds: [embed] },
            { useConfigLimits: true, limitType: MessageLimitTypes.trim }
        ).embeds[0];

        expect(rendered.description).toContain(suffix);
        expect(rendered.description).toContain("\\@everyone");
        expect(rendered.description.length).toBeLessThanOrEqual(4096);
        expect(rendered.description.split("\n").length).toBeLessThanOrEqual(10);
        expect(
            rendered.description.length + rendered.author.name.length + rendered.footer.text.length
        ).toBeLessThanOrEqual(6000);
        expect(Object.keys(rendered).sort()).toEqual(["author", "description", "footer"]);

        const fallbackRendered = renderer.render({
            embeds: [{ description: new EmbedDescription("", null, { fallback: "\u200b" }) }]
        }).embeds[0];
        expect(fallbackRendered.description).toBe("\u200b");

        const noneRendered = renderer.render(
            { embeds: [{ description: new EmbedDescription("body", "suffix") }] },
            { limitType: MessageLimitTypes.none }
        ).embeds[0];
        expect(noneRendered.description).toBe("body\n\nsuffix");

        const errorRes = renderer.render(
            { embeds: [{ description: new EmbedDescription("a".repeat(5000), "suffix") }] },
            { limitType: MessageLimitTypes.error }
        );
        expect(errorRes.content).toContain("Embed");

        expect(renderer.getLimits(true)).toEqual({
            content: { chars: 2000, lines: null },
            embed: { chars: 4096, lines: 10 },
            file: { maxBytes: null }
        });

        const smallRenderer = new DiscordReplyRenderer(
            {
                outCharLimit: 8,
                outLineLimit: 2
            },
            true
        );
        const escaped = smallRenderer.render({ content: "@here hello" }, { limitType: MessageLimitTypes.trim });
        expect(escaped.content).toBe("\\@her...");
        expect(escaped.content.length).toBeLessThanOrEqual(8);

        const multiTrim = renderer.render(
            {
                embeds: [
                    { description: "a".repeat(4096) },
                    {
                        title: "t".repeat(200),
                        fields: [
                            { name: "n1", value: "v".repeat(1000) },
                            { name: "n2", value: "v".repeat(1000) }
                        ],
                        description: "x".repeat(100)
                    }
                ]
            },
            { useConfigLimits: false, limitType: MessageLimitTypes.trim }
        );
        expect(multiTrim.embeds).toHaveLength(2);
        expect(multiTrim.embeds[1].fields).toHaveLength(2);
        expect(multiTrim.embeds[1].fields[0].value).toHaveLength(1000);
        expect(multiTrim.embeds[1].fields[1].value).toHaveLength(600);
        expect(multiTrim.embeds[1].description).toBe("x".repeat(100));
    });
});

describe("DiscordReplySender", () => {
    test("delivers 100 MiB of text without encoding it and preserves a 100 MiB binary range", async () => {
        const size = 100 * Util.dataBytes.megabyte;
        const sender = new DiscordReplySender({ maxFileSize: size });
        const msg = { reply: payload => payload, edit: payload => payload };

        const text = "a".repeat(size);
        const overflow = await sender.replyToMessage(msg, text);
        const [file] = overflow.files;
        expect(file.name).toBe("message.txt");
        expect(file.attachment).toBeInstanceOf(TextAttachment);
        expect(file.attachment.byteLength).toBe(size);
        expect(file.attachment.text === text).toBe(true);

        const bytes = Buffer.alloc(size + 2);
        const range = bytes.subarray(1, size + 1);
        const binary = await sender.editMessage(msg, { files: [{ attachment: range, name: "large.bin" }] });
        expect(binary.files[0].attachment === range).toBe(true);

        const view = new Uint8Array(bytes.buffer, bytes.byteOffset + 1, size);
        const typed = await sender.sendTo({ send: payload => payload }, { files: [view] });
        const uploaded = typed.files[0].attachment;
        expect(uploaded.buffer === bytes.buffer).toBe(true);
        expect(uploaded.byteOffset).toBe(view.byteOffset);
        expect(uploaded.byteLength).toBe(size);
    });

    test("counts UTF-8 bytes with mixed uploads and lets Discord.js consume the text repeatedly", async () => {
        const text = "π😀";
        const component = AttachmentComponent.fromText(text, "answer.txt");
        const sender = new DiscordReplySender({ maxFileSize: 7 });
        const recipient = { send: payload => payload };

        async function* source() {
            yield "a";
        }

        const view = ReplyView.compose({ files: [{ name: "extra.txt", attachment: source() }] }, component);
        const { files } = await sender.sendTo(recipient, view);
        expect(files[1].attachment).toBe(component.source);
        expect(component.source.byteLength).toBe(6);

        for (let i = 0; i < 2; i++) {
            const resolved = await MessagePayload.resolveFile(files[1]);
            expect(resolved.data.toString()).toBe(text);
        }

        sender.renderer.setLimits({ maxFileSize: 6 });
        const oversized = ReplyView.compose({ files: [{ name: "extra.txt", attachment: source() }] }, component);
        const warning = await sender.sendTo(recipient, oversized);
        expect(warning.content).toContain("Cannot send response");
        expect(warning.files).toBeUndefined();
    });

    test("Discord serialization of an upload cannot leak metadata into the next edit", async () => {
        const sender = createSender();
        const target = {
            client: new Client({ intents: [] }),
            edit(payload) {
                return MessagePayload.create(this, payload).resolveBody().body;
            }
        };

        try {
            const file = { attachment: Buffer.from("data"), name: "test.txt" };
            const upload = await sender.editMessage(target, { files: [file] });
            expect(upload.attachments).toHaveLength(1);

            const text = await sender.editMessage(target, "done");
            expect(text.attachments).toEqual([]);
            expect(ReplyView.emptyFields.attachments).toEqual([]);

            const view = ReplyView.clear({ files: [file] });
            const first = await sender.editMessage(target, view);
            const second = await sender.editMessage(target, view);
            expect(first.attachments).toHaveLength(1);
            expect(second.attachments).toHaveLength(1);
            expect(view.parts[0].render().attachments).toEqual([]);
        } finally {
            await target.client.destroy();
        }
    });

    test("replacement defaults survive overflow, file limits and deferred upload warnings", async () => {
        const sender = createSender();
        const target = { edit: payload => payload };
        const fields = { attachments: [], embeds: [], components: [] };

        const overflow = await sender.editMessage(target, "x".repeat(2001));
        expect(overflow).toMatchObject({ ...fields, content: "", files: [{ name: "message.txt" }] });

        sender.renderer.setLimits({ maxFileSize: 2 });
        const file = { attachment: Buffer.from("data"), name: "test.txt" };
        const warning = await sender.editMessage(target, { files: [file] });
        expect(warning).toMatchObject({ ...fields, content: expect.stringContaining("Cannot send") });

        async function* source() {
            yield "large";
        }

        const deferred = { files: [{ attachment: source(), name: "large.txt" }] };
        const result = await sender.editMessage(target, deferred);
        expect(result).toMatchObject({ ...fields, content: expect.stringContaining("Cannot send") });
    });

    test("strict sends reject oversized overflow files before registering a session", async () => {
        const sender = new DiscordReplySender({ maxFileSize: 2 });
        const recipient = { send: vi.fn() };
        const beforeSend = vi.fn();
        const data = "x".repeat(2001);

        const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: "owner" }) }), {
            id: "session",
            timeout: 0
        });

        for (const options of [{ throwOnFailure: true }, { session }]) {
            await expect(sender.sendTo(recipient, data, { ...options, beforeSend })).rejects.toBeInstanceOf(
                HandlerError
            );
        }

        expect(beforeSend).not.toHaveBeenCalled();
        expect(recipient.send).not.toHaveBeenCalled();
    });

    test("interaction cancellation skips preparation and interrupts a pending response fetch", async () => {
        const sender = createSender();
        const prepare = vi.spyOn(sender.renderer, "prepare");
        const controller = new AbortController();
        const options = { signal: controller.signal, fetchMessage: true };
        let started;
        const fetching = new Promise(resolve => {
            started = resolve;
        });
        const interaction = {
            deferred: false,
            replied: false,
            reply: vi.fn(async () => ({ resource: null })),
            fetchReply: () => {
                started();
                return new Promise(() => {});
            }
        };

        const pending = sender.replyToInteraction(interaction, "reply", options);
        await fetching;
        controller.abort();

        await expect(pending).rejects.toBe(controller.signal.reason);
        await expect(sender.updateInteraction(interaction, "late", options)).rejects.toBe(controller.signal.reason);
        await expect(sender.replyToInteraction(interaction, "late", options)).rejects.toBe(controller.signal.reason);
        expect(prepare).toHaveBeenCalledTimes(1);
    });

    test("replyToMessage and sendTo ignore clear: true, run beforeSend once, and handle empty payloads", async () => {
        const sender = createSender(),
            order = [],
            msg = { reply: vi.fn(payload => ({ id: "r1", payload })) };

        const controller = new AbortController();
        const sent = await sender.replyToMessage(msg, "  hi  ", {
            clear: true,
            signal: controller.signal,
            beforeSend: () => order.push("before")
        });

        expect(sent.payload).toEqual({ content: "hi" });
        expect(order).toEqual(["before"]);

        const channel = {
            send: vi
                .fn()
                .mockRejectedValueOnce({ code: RESTJSONErrorCodes.CannotSendAnEmptyMessage })
                .mockResolvedValueOnce({ id: "fallback" })
        };
        const beforeSend = vi.fn();
        await expect(sender.sendTo(channel, "ok", { beforeSend })).resolves.toEqual({ id: "fallback" });
        expect(channel.send).toHaveBeenCalledTimes(2);
        expect(channel.send.mock.calls[1][0].content).toContain("Cannot send an empty message.");
        expect(beforeSend).toHaveBeenCalledTimes(1);

        const doubleEmpty = {
            reply: vi.fn().mockRejectedValue({ code: RESTJSONErrorCodes.CannotSendAnEmptyMessage })
        };
        await expect(sender.replyToMessage(doubleEmpty, "")).rejects.toMatchObject({
            code: RESTJSONErrorCodes.CannotSendAnEmptyMessage
        });
        expect(doubleEmpty.reply).toHaveBeenCalledTimes(1);

        const strictMsg = { reply: vi.fn() };
        const register = vi.fn();
        await expect(sender.replyToMessage(strictMsg, "", { throwOnFailure: true })).rejects.toBeInstanceOf(
            HandlerError
        );
        const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: "owner" }) }), {
            id: "s1",
            timeout: 0
        });

        await expect(sender.replyToMessage(strictMsg, "", { session, beforeSend: register })).rejects.toBeInstanceOf(
            HandlerError
        );
        expect(register).not.toHaveBeenCalled();
        expect(strictMsg.reply).not.toHaveBeenCalled();

        controller.abort();
        await expect(sender.replyToMessage(strictMsg, "late", { signal: controller.signal })).rejects.toBe(
            controller.signal.reason
        );
        expect(strictMsg.reply).not.toHaveBeenCalled();
    });

    test("aborting inside beforeSend prevents dispatch and a synchronous transport abort observes rejection", async () => {
        const sender = createSender();
        const controller = new AbortController();
        const msg = { reply: vi.fn() };
        const options = { signal: controller.signal, beforeSend: () => controller.abort() };

        await expect(sender.replyToMessage(msg, "cancel", options)).rejects.toBe(controller.signal.reason);
        expect(msg.reply).not.toHaveBeenCalled();

        const sending = new AbortController();
        msg.reply.mockImplementation(() => {
            sending.abort();
            return Promise.reject(new TypeError("dispatch failed"));
        });

        const pending = sender.replyToMessage(msg, "send", { signal: sending.signal });
        await expect(pending).rejects.toBe(sending.signal.reason);
        expect(msg.reply).toHaveBeenCalledOnce();
    });

    test("replyToMessage cleans up aborted in-flight replies and absorbs late rejections", async () => {
        const sender = createSender(),
            deleteSpy = vi.fn(async () => undefined);

        let resolveSend;
        const msg = {
            reply: vi.fn(
                () =>
                    new Promise(resolve => {
                        resolveSend = () => resolve({ id: "slow", delete: deleteSpy });
                    })
            )
        };

        const controller = new AbortController(),
            pending = sender.replyToMessage(msg, "slow", { signal: controller.signal, deleteOnAbort: true });

        controller.abort();
        await expect(pending).rejects.toBe(controller.signal.reason);

        resolveSend();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(deleteSpy).toHaveBeenCalledTimes(1);

        let rejectLate;
        const failingMsg = {
            reply: vi.fn(
                () =>
                    new Promise((_, reject) => {
                        rejectLate = () => reject(new Error("late failure"));
                    })
            )
        };

        const lateController = new AbortController(),
            latePending = sender.replyToMessage(failingMsg, "slow", {
                signal: lateController.signal,
                deleteOnAbort: true
            });

        lateController.abort();
        await expect(latePending).rejects.toBe(lateController.signal.reason);
        rejectLate();
        await new Promise(resolve => setTimeout(resolve, 10));
    });

    test("editMessage clears by default, supports clear: false, preserves clear on empty fallback, and never deletes on abort", async () => {
        const sender = createSender(),
            deleteSpy = vi.fn(async () => undefined);

        const target = {
            edit: vi.fn(async payload => ({ id: "e1", payload, delete: deleteSpy })),
            delete: deleteSpy
        };

        await sender.editMessage(target, "  updated  ");
        expect(target.edit).toHaveBeenLastCalledWith({
            content: "updated",
            embeds: [],
            attachments: [],
            components: []
        });

        await sender.editMessage(target, { components: [] }, { clear: false });
        expect(target.edit).toHaveBeenLastCalledWith({ components: [] });

        const emptyCleared = {
            edit: vi
                .fn()
                .mockRejectedValueOnce({ code: RESTJSONErrorCodes.CannotSendAnEmptyMessage })
                .mockResolvedValueOnce({ id: "e2" })
        };
        await expect(sender.editMessage(emptyCleared, "")).resolves.toEqual({ id: "e2" });
        expect(emptyCleared.edit).toHaveBeenNthCalledWith(2, {
            content: " ",
            embeds: [],
            attachments: [],
            components: []
        });

        const emptyPatch = { edit: vi.fn().mockResolvedValueOnce({ id: "e3" }) };
        await expect(sender.editMessage(emptyPatch, "", { clear: false })).resolves.toEqual({ id: "e3" });
        expect(emptyPatch.edit).toHaveBeenCalledWith({ content: " " });

        let resolveEdit;
        const slowEdit = {
            edit: vi.fn(
                () =>
                    new Promise(resolve => {
                        resolveEdit = () => resolve({ id: "e4", delete: deleteSpy });
                    })
            ),
            delete: deleteSpy
        };
        const controller = new AbortController(),
            editPromise = sender.editMessage(slowEdit, "updated", {
                signal: controller.signal,
                deleteOnAbort: true
            });

        controller.abort();
        await expect(editPromise).rejects.toBe(controller.signal.reason);

        resolveEdit();
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(deleteSpy).not.toHaveBeenCalled();
    });

    test("ephemeral batch editors target the current reply and preserve edit defaults", async () => {
        const sender = createSender();
        const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: "owner" }) }), {
            timeout: 0
        });
        const interaction = {
            deferred: true,
            replied: false,
            ephemeral: true,
            editReply: vi.fn().mockResolvedValue({ id: "original" }),
            followUp: vi.fn().mockResolvedValue({ id: "second" }),
            webhook: { editMessage: vi.fn() }
        };
        const options = Object.freeze({ session, ephemeral: true, clear: true });

        const replies = await sender.replyToInteraction(interaction, ["first", "next"], options);
        expect(interaction.editReply).toHaveBeenCalledWith({ content: "first" });
        expect(interaction.followUp).toHaveBeenCalledWith({ content: "next", ephemeral: true });

        session.setMessage(replies[1]);
        await session.edit("updated");
        expect(interaction.webhook.editMessage).toHaveBeenCalledWith("second", {
            content: "updated",
            embeds: [],
            attachments: [],
            components: []
        });

        await sender.updateInteraction(interaction, "replace", { session });
        await session.edit({ components: [] }, { clear: false });
        expect(interaction.editReply).toHaveBeenLastCalledWith({ components: [] });
        expect(interaction.webhook.editMessage).toHaveBeenCalledOnce();
    });

    test("updateInteraction clears by default and supports clear: false", async () => {
        const sender = createSender(),
            interaction = {
                deferred: false,
                replied: false,
                update: vi.fn(async payload => ({ id: "u1", payload })),
                editReply: vi.fn(async payload => ({ id: "u2", payload }))
            };

        await sender.updateInteraction(interaction, "done");
        expect(interaction.update).toHaveBeenCalledWith({
            content: "done",
            embeds: [],
            attachments: [],
            components: []
        });

        interaction.replied = true;
        await sender.updateInteraction(interaction, { components: [] }, { clear: false });
        expect(interaction.editReply).toHaveBeenCalledWith({ components: [] });
    });
});
