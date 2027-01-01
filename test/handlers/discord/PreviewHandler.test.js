import { Attachment, ChannelType, Collection } from "discord.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createDiscordMessage } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;
let PreviewHandler;
let HandlerError;
let handler;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            commands: {
                minResponseTime: 0
            }
        }
    });

    ({ default: PreviewHandler } = await import("../../../src/handlers/discord/PreviewHandler.js"));

    handler = new PreviewHandler(true);
    handler.load();
});

afterEach(async () => {
    await handler.unload();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("PreviewHandler", () => {
    test("detects previewable links and removes them from content", () => {
        const content =
            "see https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678 please";
        expect(handler.canPreview(content)).toBe(true);
        expect(handler.removeLink(content)).not.toContain(
            "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678"
        );
    });

    test("links attachments that Discord returns without a media type", async () => {
        const url = "https://example.com/data.bin";
        const attachment = new Attachment({
            id: "1",
            filename: "data.bin",
            size: 12,
            url,
            proxy_url: url
        });

        runtime.client.fetchMessage = async () =>
            createDiscordMessage("", {
                attachments: new Collection([[attachment.id, attachment]]),
                author: {
                    displayName: "Poster",
                    displayAvatarURL: () => "https://example.com/avatar.png"
                }
            });

        const msg = createDiscordMessage(
            "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678"
        );

        const preview = await handler.generatePreview(msg, msg.content);
        const {
            embeds: [embed]
        } = runtime.client.replyDelivery.renderer.render({ embeds: [preview] });
        expect(embed.description).toContain(`[\\[Attachment (data.bin)\\]](${url})`);
        expect(embed.image).toBeUndefined();
    });

    test("generates embeds from fetched messages and handles execution errors", async () => {
        const attachments = [];
        attachments.first = () => ({
            contentType: "image/png",
            name: "image.png",
            url: "https://example.com/image.png"
        });

        runtime.client.fetchMessage = async () => ({
            content: "preview body",
            attachments,
            channel: {
                id: "2",
                type: ChannelType.GuildText,
                name: "general"
            },
            guild: {
                id: "1",
                name: "Guild"
            },
            author: {
                displayName: "Poster",
                displayAvatarURL: () => "https://example.com/avatar.png"
            },
            createdTimestamp: 1000
        });

        const msg = createDiscordMessage(
            "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678",
            {
                author: {
                    id: "9",
                    username: "Caller"
                },
                channel: {
                    id: "10",
                    name: "caller",
                    type: ChannelType.GuildText,
                    send: async data => data,
                    sendTyping: async () => undefined
                }
            }
        );

        const preview = await handler.generatePreview(msg, msg.content);
        const {
            embeds: [embed]
        } = runtime.client.replyDelivery.renderer.render({ embeds: [preview] });
        expect(embed.description).toContain("preview");
        expect(embed.description).toContain("Jump to Message");

        runtime.client.fetchMessage = async () => null;
        await expect(handler.execute(msg)).resolves.toBe(false);

        const replyWithErrorSpy = vi.spyOn(handler, "replyWithError").mockResolvedValue(undefined);
        runtime.client.fetchMessage = async () => {
            throw new Error("boom");
        };

        await expect(handler.execute(msg)).resolves.toBe(true);
        expect(replyWithErrorSpy).toHaveBeenCalledWith(msg, expect.any(Error), "preview", "generating preview");
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;
    let PreviewHandler;
    let handler;

    beforeEach(async () => {
        runtime = await createRuntime({
            loadManagers: false,
            loadVMs: false,
            config: {
                commands: {
                    minResponseTime: 0
                }
            }
        });

        ({ default: PreviewHandler } = await import("../../../src/handlers/discord/PreviewHandler.js"));
        ({ default: HandlerError } = await import("../../../src/errors/HandlerError.js"));

        handler = new PreviewHandler(true);
        handler.load();
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await handler.unload();
        await cleanupRuntime(runtime);
        runtime = null;
    });

    describe("PreviewHandler branch coverage", () => {
        test("handles disabled or invalid preview inputs and DM attachment-only previews", async () => {
            expect(handler.canPreview(123)).toBe(false);
            handler.enabled = false;
            expect(handler.canPreview("https://discord.com/channels/1/2/3")).toBe(false);
            handler.enabled = true;

            const msg = createDiscordMessage("hello");
            await expect(handler.generatePreview(msg, "hello")).rejects.toThrow("Invalid input string");

            const attachments = [
                {
                    contentType: "video/mp4",
                    name: "clip.mp4",
                    url: "https://example.com/clip.mp4"
                }
            ];
            attachments.first = () => attachments[0];

            runtime.client.fetchMessage = async () => ({
                content: "",
                attachments,
                channel: {
                    id: "2",
                    type: ChannelType.DM,
                    name: "dm"
                },
                author: {
                    displayName: "Poster",
                    displayAvatarURL: () => "https://example.com/avatar.png"
                },
                createdTimestamp: 1000
            });

            const previewMsg = createDiscordMessage(
                "https://discord.com/channels/@me/123456789012345678/123456789012345678",
                {
                    author: {
                        id: "9",
                        username: "Caller"
                    }
                }
            );

            const preview = await handler.generatePreview(previewMsg, previewMsg.content);
            const {
                embeds: [embed]
            } = runtime.client.replyDelivery.renderer.render({ embeds: [preview] });
            expect(embed.description).toContain("Video");
            expect(embed.description).not.toContain("Jump to Message");
        });

        test("preserves jump link and enforces char and line limits through reply trimming", async () => {
            const { chars: embedChar, lines: embedLine } = runtime.client.replyDelivery.renderer.getLimits(true).embed;

            runtime.client.fetchMessage = async () => ({
                content: `${"@everyone ".repeat(500)}\n${"line\n".repeat(100)}`,
                attachments: new Collection(),
                channel: {
                    id: "2",
                    type: ChannelType.GuildText,
                    name: "general"
                },
                guild: {
                    id: "1",
                    name: "Guild"
                },
                author: {
                    displayName: "Poster",
                    displayAvatarURL: () => "https://example.com/avatar.png"
                },
                createdTimestamp: 1000
            });

            const replySpy = vi.fn(async data => data);
            const msg = createDiscordMessage(
                "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678",
                {
                    author: {
                        id: "9",
                        username: "Caller"
                    },
                    channel: {
                        id: "10",
                        name: "caller",
                        type: ChannelType.GuildText,
                        send: async data => data,
                        sendTyping: async () => undefined
                    },
                    reply: replySpy
                }
            );

            await expect(handler.execute(msg)).resolves.toBe(true);
            const sentEmbed = replySpy.mock.calls[0][0].embeds[0];
            expect(sentEmbed.description).toContain("Jump to Message");
            expect(sentEmbed.description).toContain("\\@everyone");
            expect(sentEmbed.description.length).toBeLessThanOrEqual(embedChar);
            expect(sentEmbed.description.split("\n").length).toBeLessThanOrEqual(embedLine);
        });

        test("replies with warning messages for handled preview errors", async () => {
            const msg = createDiscordMessage(
                "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678"
            );

            vi.spyOn(handler, "generatePreview").mockRejectedValue(new HandlerError("Preview access denied"));

            const replySpy = vi.spyOn(handler, "reply").mockResolvedValue(undefined);

            await expect(handler.execute(msg)).resolves.toBe(true);
            expect(replySpy).toHaveBeenCalledTimes(1);
            const [target, warning] = replySpy.mock.calls[0];
            expect(target).toBe(msg);
            expect(runtime.client.replyDelivery.renderer.render(warning).content).toBe(
                ":warning: Preview access denied."
            );
        });

        test("stops send timing and rethrows when preview delivery fails", async () => {
            const Benchmark = (await import("../../../src/util/misc/Benchmark.js")).default;
            Benchmark.clear();

            runtime.client.fetchMessage = async () => ({
                content: "preview body",
                attachments: new Collection(),
                channel: {
                    id: "2",
                    type: ChannelType.GuildText,
                    name: "general"
                },
                guild: {
                    id: "1",
                    name: "Guild"
                },
                author: {
                    displayName: "Poster",
                    displayAvatarURL: () => "https://example.com/avatar.png"
                },
                createdTimestamp: 1000
            });

            const msg = createDiscordMessage(
                "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678",
                {
                    author: {
                        id: "9",
                        username: "Caller"
                    },
                    channel: {
                        id: "10",
                        name: "caller",
                        type: ChannelType.GuildText,
                        send: async data => data,
                        sendTyping: async () => undefined
                    }
                }
            );

            vi.spyOn(handler, "reply").mockRejectedValueOnce(new Error("preview send failed"));

            await expect(handler.execute(msg)).rejects.toThrow("preview send failed");
            expect(Benchmark.timepoints.has("preview_send")).toBe(false);

            runtime.client.fetchMessage = async () => null;
            await expect(handler.generatePreview(msg, msg.content)).rejects.toThrow("Preview message not found");
            expect(Benchmark.timepoints.has("preview_generate")).toBe(false);
        });

        test("handles DM previews where prevMsg.guild is null", async () => {
            runtime.client.fetchMessage = async () => ({
                content: "dm body",
                attachments: new Collection(),
                channel: {
                    id: "2",
                    type: ChannelType.DM
                },
                guild: null,
                author: {
                    displayName: "Sender",
                    displayAvatarURL: () => "https://example.com/avatar.png"
                },
                createdTimestamp: 1000
            });

            const msg = createDiscordMessage("https://discord.com/channels/@me/123456789012345678/123456789012345678");

            const preview = await handler.generatePreview(msg, msg.content);
            expect(preview.footer.text).toBe("From DMs");
        });
    });
});
