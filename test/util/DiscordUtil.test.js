import { describe, expect, test } from "vitest";
import { ChannelType, EmbedBuilder, AttachmentBuilder, PermissionsBitField } from "discord.js";

import DiscordReplyRenderer from "../../src/client/reply/DiscordReplyRenderer.js";
import EmbedDescription from "../../src/client/reply/EmbedDescription.js";
import AttachmentComponent from "../../src/structures/components/AttachmentComponent.js";
import ReplyView from "../../src/structures/views/ReplyView.js";

import { fmt, richBlock, TextFormats } from "../../src/structures/text/format.js";

import DiscordUtil from "../../src/util/DiscordUtil.js";

import UtilError from "../../src/errors/UtilError.js";

describe("DiscordUtil", () => {
    test("finds channel IDs only from channel mentions", () => {
        expect(
            DiscordUtil.findChannelIds("<#1268613021123608682> <@1268613021123608682> and 1268613021123608682")
        ).toEqual(["1268613021123608682"]);
        expect(DiscordUtil.findChannelIds("no channel mentions")).toEqual([]);
    });

    test("finds user ids, codeblocks, and parses message or attachment urls", () => {
        expect(DiscordUtil.getMessageUrl("@me", "123", "456")).toBe("https://www.discord.com/channels/@me/123/456");
        expect(DiscordUtil.findUserIds("123456789012345678 and 987654321098765432")).toEqual([
            "123456789012345678",
            "987654321098765432"
        ]);

        expect(DiscordUtil.findCodeblocks("```js\nx\n``` and `y`")).toHaveLength(2);
        expect(DiscordUtil.findCodeblocks("`x` `y`")).toHaveLength(2);
        expect(DiscordUtil.maskCodeblocks("rabbit `leveret` bunny")).toBe("rabbit" + " ".repeat(11) + "bunny");

        expect(
            DiscordUtil.parseMessageUrl(
                "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678"
            )
        ).toEqual(
            expect.objectContaining({
                sv_id: "123456789012345678",
                ch_id: "123456789012345678",
                msg_id: "123456789012345678"
            })
        );

        expect(
            DiscordUtil.findMessageUrls(
                "https://discord.com/channels/123456789012345678/123456789012345678/123456789012345678"
            )
        ).toHaveLength(1);

        expect(
            DiscordUtil.findAttachmentUrls("https://cdn.discordapp.com/attachments/1/2/file.txt?ex=aa&is=bb&hm=cc")[0]
        ).toEqual(
            expect.objectContaining({
                serverId: "1",
                channelId: "2",
                file: "file.txt"
            })
        );
    });

    test("finds normal and legacy user mentions", () => {
        expect(DiscordUtil.findMentions("<@123456789012345678> <@!987654321098765432>")).toEqual([
            "123456789012345678",
            "987654321098765432"
        ]);
    });

    test("distinguishes a complete user token from an ID embedded in text", () => {
        const id = "123456789012345678";

        for (const token of [id, `<@${id}>`, `<@!${id}>`]) {
            expect(DiscordUtil.parseUserToken(token)).toBe(id);
        }

        for (const text of [`x${id}`, `<#${id}>`, `<@&${id}>`, `<@${id}`, `${id}!`]) {
            expect(DiscordUtil.parseUserId(text)).toBe(id);
            expect(DiscordUtil.parseUserToken(text)).toBeNull();
        }
    });

    test("formats partial user objects without throwing", () => {
        expect(DiscordUtil.formatUser({ id: "123" }).render(false)).toBe("123");
    });

    test("identifies and parses attachment URLs", () => {
        const url = "https://cdn.discordapp.com/attachments/123456789/987654321/image.png?ex=6500&is=6400&hm=abcd",
            bareUrl = "https://cdn.discordapp.com/attachments/123456789/987654321/image.png",
            proxyUrl =
                "https://media.discordapp.net/attachments/123456789/987654321/image.png?is=6400&hm=abcd&ex=6500&format=webp&width=640&";

        expect(DiscordUtil.isAttachmentUrl(url)).toBe(true);
        expect(DiscordUtil.isAttachmentUrl(bareUrl)).toBe(true);
        expect(DiscordUtil.isAttachmentUrl(proxyUrl)).toBe(true);
        expect(DiscordUtil.isAttachmentUrl("not a discord attachment")).toBe(false);
        expect(DiscordUtil.isAttachmentUrl("")).toBe(false);
        expect(DiscordUtil.isAttachmentUrl(null)).toBe(false);

        expect(DiscordUtil.parseAttachmentUrl(proxyUrl)).toMatchObject({
            subdomain: "media",
            tld: "net",
            serverId: "123456789",
            channelId: "987654321",
            file: "image.png",
            ex: "6500",
            is: "6400",
            hm: "abcd"
        });

        expect(DiscordUtil.findAttachmentUrls(`[pic](${proxyUrl})`)).toHaveLength(1);
        expect(DiscordUtil.findAttachmentUrls(`[pic](${proxyUrl})`)[0].search).toBe(
            "?is=6400&hm=abcd&ex=6500&format=webp&width=640&"
        );

        expect(DiscordUtil.hasAttachmentUrls(`Here is a file: ${bareUrl} check it out`)).toBe(true);
        expect(DiscordUtil.hasAttachmentUrls("no attachments here")).toBe(false);
        expect(DiscordUtil.hasAttachmentUrls("")).toBe(false);
        expect(DiscordUtil.hasAttachmentUrls(null)).toBe(false);

        expect(DiscordUtil.parseAttachmentUrl("not a discord attachment")).toBeNull();
    });

    test("parses user/channel ids, canonicalizes media URLs, and collects or replaces attachment links in text", () => {
        const now = 1_750_000_000_000,
            expiredHex = Math.floor((now - 60_000) / 1000).toString(16),
            freshHex = Math.floor((now + 3_600_000) / 1000).toString(16);

        const expiredUrl = `https://media.discordapp.net/attachments/1/2/old.png?ex=${expiredHex}&is=01&hm=aa&format=webp&amp;`,
            freshUrl = `https://cdn.discordapp.com/attachments/1/2/new.png?ex=${freshHex}&is=01&hm=bb`,
            unsignedUrl = "https://cdn.discordapp.com/attachments/1/2/unsigned.png";

        expect(DiscordUtil.parseChannelId("<#1268613021123608682>")).toBe("1268613021123608682");
        expect(DiscordUtil.parseChannelId("1268613021123608682")).toBe("1268613021123608682");
        expect(DiscordUtil.parseChannelId("not-an-id")).toBeNull();

        expect(DiscordUtil.parseUserId("<@!1268613021123608682>")).toBe("1268613021123608682");
        expect(DiscordUtil.parseUserId("not-an-id")).toBeNull();

        expect(DiscordUtil.isAttachmentExpired(expiredUrl, now)).toBe(true);
        expect(DiscordUtil.isAttachmentExpired(unsignedUrl, now)).toBe(true);
        expect(DiscordUtil.isAttachmentExpired(freshUrl, now)).toBe(false);
        expect(DiscordUtil.isAttachmentExpired("https://example.com/a.png", now)).toBe(false);

        expect(DiscordUtil.canonicalAttachmentUrl(expiredUrl)).toBe(
            `https://cdn.discordapp.com/attachments/1/2/old.png?ex=${expiredHex}&is=01&hm=aa`
        );

        expect(
            DiscordUtil.collectAttachmentUrls(
                `Old [img](${expiredUrl}) and unsigned ${unsignedUrl} and fresh ${freshUrl}`,
                { now }
            )
        ).toEqual([DiscordUtil.normalizeAttachmentUrl(expiredUrl), unsignedUrl]);

        const refreshed = new Map([
            [
                DiscordUtil.normalizeAttachmentUrl(expiredUrl),
                `https://cdn.discordapp.com/attachments/1/2/old.png?ex=${freshHex}`
            ],
            [unsignedUrl, `https://cdn.discordapp.com/attachments/1/2/unsigned.png?ex=${freshHex}`]
        ]);

        expect(
            DiscordUtil.replaceAttachmentUrlsInText(
                `Old [img](${expiredUrl}) and unsigned ${unsignedUrl} and fresh ${freshUrl}`,
                refreshed
            )
        ).toBe(
            `Old [img](https://cdn.discordapp.com/attachments/1/2/old.png?ex=${freshHex}) and unsigned https://cdn.discordapp.com/attachments/1/2/unsigned.png?ex=${freshHex} and fresh ${freshUrl}`
        );
    });

    test("checks channel permissions and searchability across text and thread channels", () => {
        const makePerms = granted => ({
            has: perms => granted.has(perms)
        });
        const readableChannel = {
            type: ChannelType.GuildText,
            isTextBased: () => true,
            memberPermissions: member =>
                member.id === "allowed"
                    ? makePerms(new PermissionsBitField(DiscordUtil.readMessagePermissions))
                    : makePerms(new PermissionsBitField(PermissionsBitField.Flags.ViewChannel))
        };
        const threadChannel = {
            type: ChannelType.PublicThread,
            isTextBased: () => true,
            parent: readableChannel
        };
        const voiceChannel = {
            type: ChannelType.GuildVoice,
            isTextBased: () => false,
            memberPermissions: () => makePerms(new PermissionsBitField(DiscordUtil.readMessagePermissions))
        };

        expect(DiscordUtil.hasChannelPermissions(readableChannel, null, DiscordUtil.readMessagePermissions)).toBe(
            false
        );
        expect(
            DiscordUtil.hasChannelPermissions(threadChannel, { id: "allowed" }, DiscordUtil.readMessagePermissions)
        ).toBe(true);
        expect(
            DiscordUtil.hasChannelPermissions(readableChannel, { id: "limited" }, DiscordUtil.readMessagePermissions)
        ).toBe(false);
        expect(DiscordUtil.isSearchableChannel(readableChannel, { id: "allowed" }, null)).toBe(true);
        expect(DiscordUtil.isSearchableChannel(readableChannel, null, { id: "allowed" })).toBe(true);
        expect(DiscordUtil.isSearchableChannel(readableChannel, { id: "limited" }, { id: "allowed" })).toBe(false);
        expect(DiscordUtil.isSearchableChannel(voiceChannel, null, null)).toBe(false);
    });

    test("markdown trimming closes delimiters opened after the first character", () => {
        expect(DiscordUtil.markdownTrimString("x **abcdef**", 4, 1)).toMatch(/\*\*$/);

        const tight = DiscordUtil.markdownTrimString("x **abcdef**", 9, 1, { tight: true });
        expect(tight.length).toBeLessThanOrEqual(9);
        expect(tight.split("\n").length).toBeLessThanOrEqual(1);
        expect(tight).toMatch(/\*\*$/);

        const astral = DiscordUtil.markdownTrimString("x **😀abcdef**", 11, 1, { tight: true });
        expect(astral).toBe("x **😀...**");
        expect(astral.length).toBeLessThanOrEqual(11);

        expect(DiscordUtil.markdownTrimString("short", 20, 5)).toBe("short");
    });

    test("formats channel names and stringifies, sizes, and trims embeds", () => {
        expect(DiscordUtil.formatChannelName({ type: ChannelType.DM }, null)).toBe("DMs");
        expect(
            DiscordUtil.formatChannelName(
                {
                    type: ChannelType.PublicThread,
                    name: "thread",
                    parent: { name: "parent" },
                    guild: { id: "2", name: "Other" }
                },
                { id: "1" }
            )
        ).toContain("thread");

        const embed = {
            author: {
                name: "Author",
                icon_url: "https://example.com/icon.png"
            },
            title: "Title",
            url: "https://example.com",
            description: "Line 1\nLine 2",
            thumbnail: {
                url: "https://example.com/thumb.png"
            },
            image: {
                url: "https://example.com/image.png"
            },
            fields: [{ name: "Field", value: "Value", inline: true }],
            footer: {
                text: "Footer",
                icon_url: "https://example.com/footer.png"
            },
            timestamp: new Date(0).toISOString()
        };

        const built = DiscordUtil.getBuiltEmbed(embed);
        const countOptions = {
            count: "chars",
            areas: ["content", "details", "fields"],
            urls: true
        };
        expect(built).toEqual(expect.any(Object));
        expect(DiscordUtil.stringifyEmbed(built, { headers: true, urls: true })).toContain("[Title]");
        expect(DiscordUtil.stringifyEmbed(built, 5)).toContain("Title");
        expect(DiscordUtil.getEmbedSize(built, countOptions)).toBeGreaterThan(0);
        expect(DiscordUtil.getEmbedSize(built, 5)).toBeGreaterThan(0);
        expect(DiscordUtil.embedOverSizeLimit(built, 1, undefined, countOptions)).toEqual([expect.any(Number), null]);
        expect(
            DiscordUtil.embedOverSizeLimit(built, undefined, 1, {
                ...countOptions,
                count: "lines"
            })
        ).toEqual([null, expect.any(Number)]);
        expect(DiscordUtil.embedOverSizeLimit(built, 1, undefined, 5)).toEqual([expect.any(Number), null]);

        expect(DiscordUtil.embedLimits).toMatchObject({
            title: 256,
            description: 4096,
            author: 256,
            footer: 2048,
            fields: 25,
            fieldName: 256,
            fieldValue: 1024,
            total: 6000
        });

        const components = DiscordUtil.getEmbedComponentsSize(built, countOptions);
        expect(components.total).toBe(DiscordUtil.getEmbedSize(built, countOptions));
        expect(components.title).toBeGreaterThan(0);
        expect(components.fields).toHaveLength(1);
        expect(components.fields[0].name).toBeGreaterThan(0);
        expect(components.fields[0].value).toBeGreaterThan(0);

        expect(DiscordUtil.getEmbedComponentsSize(null).total).toBe(0);

        expect(DiscordUtil.embedComponentsOverSizeLimit(built)).toBe(false);
        expect(DiscordUtil.embedComponentsOverSizeLimit(built, { total: 1 })).toMatchObject({
            total: [expect.any(Number), 1]
        });

        expect(DiscordUtil.embedOverSizeLimit(built, 1, 1, countOptions)).toEqual([
            expect.any(Number),
            expect.any(Number)
        ]);
        expect(DiscordUtil.embedOverSizeLimit({ description: "abc\ndef\nghi" }, 5, 2)).toEqual([11, 3]);

        const trimmed = DiscordUtil.trimEmbed(built, 4, 1);
        expect(trimmed.author.name).toBe("A...");
        expect(trimmed.description).toBeUndefined();
        expect(() => DiscordUtil.trimEmbed(built, 4, 1, 5)).not.toThrow();

        const original = {
            author: { name: "A".repeat(20) },
            footer: { text: "F".repeat(20) },
            description: new EmbedDescription("line1\nline2\nline3\nline4", "[Link](https://example.com)")
        };
        const originalSnapshot = { ...original };
        const suffixTrimmed = DiscordUtil.trimEmbed(original, 85, 4, {
            maxTotal: 75
        });
        expect(original).toEqual(originalSnapshot);
        expect(suffixTrimmed.description).toContain("[Link](https://example.com)");
        expect(suffixTrimmed.description.length).toBeLessThanOrEqual(35);
        expect(suffixTrimmed.description.split("\n").length).toBeLessThanOrEqual(2);

        const charLimitTotal = DiscordUtil.trimEmbed(
            {
                author: { name: "A".repeat(20) },
                footer: { text: "F".repeat(20) },
                description: "x".repeat(50)
            },
            60,
            null
        );
        expect(
            charLimitTotal.author.name.length + charLimitTotal.footer.text.length + charLimitTotal.description.length
        ).toBeLessThanOrEqual(60);

        const unnormalizedDesc = new EmbedDescription(
            richBlock(TextFormats.discord, "hello world"),
            fmt`[Jump](https://example.com)`,
            { fallback: "\u200b" }
        );
        expect(unnormalizedDesc.toString()).toContain("hello world");
        expect(unnormalizedDesc.toString()).toContain("Jump");
        expect(DiscordUtil.stringifyEmbed({ title: "T", description: unnormalizedDesc })).toContain("hello world");
        expect(DiscordUtil.getEmbedSize({ description: unnormalizedDesc })).toBe(unnormalizedDesc.toString().length);
        expect(DiscordUtil.getEmbedComponentsSize({ description: unnormalizedDesc }).description).toBe(
            unnormalizedDesc.toString().length
        );
        expect(DiscordUtil.trimEmbed({ description: unnormalizedDesc }, 20, null).description).toContain("Jump");

        const normalizedDesc = new EmbedDescription("hello world", "footer link");
        expect(DiscordUtil.stringifyEmbed({ title: "T", description: normalizedDesc })).toContain("hello world");
        expect(DiscordUtil.getEmbedSize({ description: normalizedDesc })).toBe(normalizedDesc.toString().length);
        expect(DiscordUtil.getEmbedComponentsSize({ description: normalizedDesc }).description).toBe(
            normalizedDesc.toString().length
        );

        const iconOnly = DiscordUtil.trimEmbed(
            {
                author: { icon_url: "https://example.com/a.png" },
                footer: { icon_url: "https://example.com/f.png" },
                description: "hi"
            },
            100,
            null
        );
        expect(iconOnly.description).toBe("hi");

        const progressiveFields = DiscordUtil.trimEmbed(
            {
                title: "T".repeat(100),
                fields: [{ name: "n", value: "v".repeat(500) }],
                description: "ok"
            },
            1000,
            null,
            { maxTotal: 200 }
        );
        expect(progressiveFields.description).toBe("ok");
        expect(progressiveFields.fields).toHaveLength(1);
        expect(DiscordUtil.getEmbedSize(progressiveFields)).toBeLessThanOrEqual(200);

        const trimFieldsFirst = DiscordUtil.trimEmbed(
            {
                fields: [{ name: "n".repeat(300), value: "v".repeat(1200) }]
            },
            2000,
            null
        );
        expect(trimFieldsFirst.fields).toHaveLength(1);
        expect(trimFieldsFirst.fields[0].name.length).toBe(256);
        expect(trimFieldsFirst.fields[0].value.length).toBe(1024);

        const tightTotal = DiscordUtil.trimEmbed(
            {
                author: { name: "A".repeat(20) },
                description: "abcdef"
            },
            100,
            null,
            { maxTotal: 22 }
        );
        expect(tightTotal.description).toBe("..");
        expect(tightTotal.author.name.length + tightTotal.description.length).toBeLessThanOrEqual(22);

        const oversizedFieldVal = {
            fields: [{ name: "Valid", value: "a".repeat(1025) }]
        };
        expect(DiscordUtil.embedComponentsOverSizeLimit(oversizedFieldVal)).toEqual({
            fields: [{ index: 0, value: [1025, 1024] }]
        });

        const oversizedFieldName = {
            fields: [{ name: "a".repeat(257), value: "Valid" }]
        };
        expect(DiscordUtil.embedComponentsOverSizeLimit(oversizedFieldName)).toEqual({
            fields: [{ index: 0, name: [257, 256] }]
        });

        const oversizedFieldsCount = {
            fields: Array(26).fill({ name: "f", value: "v" })
        };
        expect(DiscordUtil.embedComponentsOverSizeLimit(oversizedFieldsCount)).toEqual({
            fieldsCount: [26, 25]
        });
    });

    test("rebinds message channels from client cache", () => {
        const msg = { channel: { id: "123" } };
        DiscordUtil.rebindMessage(msg, {
            channels: {
                cache: new Map([["123", { id: "123", name: "general" }]])
            }
        });
        expect(msg.channel.name).toBe("general");
    });

    test("escapes literal names when composing Discord users", () => {
        expect(DiscordUtil.formatUser("_name_", "12345").render(true)).toBe("\\_name\\_ (`12345`)");
    });

    test("formats users across diverse inputs, formats, and options", () => {
        const name = DiscordUtil.formatUser("alex", "12345");
        expect(name.render(true)).toBe("alex (`12345`)");
        expect(name.render(false)).toBe("alex (12345)");
        expect(DiscordUtil.formatUser({ id: "12345", username: "alex" }).render(true)).toBe("alex (`12345`)");

        const id = DiscordUtil.formatUser("12345");
        expect(id.render(true)).toBe("`12345`");
        expect(id.render(false)).toBe("12345");
        expect(DiscordUtil.formatUser("0").render(false)).toBe("invalid");
        expect(DiscordUtil.formatUser(null).render(false)).toBe("invalid");

        const possessive = { possessive: true };
        expect(DiscordUtil.formatUser("alex", "12345", possessive).render(true)).toBe("alex's (`12345`)");
        expect(DiscordUtil.formatUser("12345", null, possessive).render(true)).toBe("`12345`'s");

        const owner = { format: "owner" };
        const nickname = DiscordUtil.formatUser(
            { user: { id: "12345", username: "alex" }, nickname: "ally" },
            null,
            owner
        );
        expect(nickname.render(true)).toBe("`alex` (also known as **ally**)");
        expect(nickname.render(false)).toBe("alex (also known as ally)");
        expect(DiscordUtil.formatUser({ id: "12345", username: "alex" }, null, owner).render(true)).toBe("`alex`");
        expect(DiscordUtil.formatUser("12345", null, owner).render(true)).toBe("`12345`");
        expect(() => DiscordUtil.formatUser("alex", "12345", { format: "invalid" })).toThrow(UtilError);
    });

    test("formats error embed and overflows to file attachment when exceeding char limit", () => {
        const shortRes = DiscordUtil.formatErrorEmbed("Header:", new Error("short error"), {
            charLimit: 1000
        });
        expect(shortRes.content).toBe("Header:");
        expect(shortRes.embeds).toHaveLength(1);
        expect(shortRes.embeds[0].data.description).toContain("```js\nError: short error");
        expect(shortRes.files).toBeUndefined();

        const customRes = DiscordUtil.formatErrorEmbed("Header:", new Error("py error"), {
            lang: "py"
        });
        expect(customRes.embeds[0].data.description).toContain("```py\nError: py error");

        const longError = "a".repeat(1500);
        const longRes = DiscordUtil.formatErrorEmbed("Header:", longError, {
            filename: "custom_error.txt",
            charLimit: 1000
        });
        expect(longRes.content).toBe("Header:");
        expect(longRes.embeds).toBeUndefined();
        expect(longRes.files).toHaveLength(1);
        expect(longRes.files[0].name).toBe("custom_error.txt");
    });

    test("bounds raw and structured previews before redaction and serialization", () => {
        const content = "start " + "x".repeat(10000) + " end";
        const lengths = [];
        const redactText = text => {
            lengths.push(text.length);
            return text.replace("start", "masked");
        };

        for (const data of [content, { content }, ReplyView.compose({ content })]) {
            const log = DiscordUtil.formatMessageLog(data, 80, 120, { redactText });
            expect(log).toContain("masked");
            expect(log).not.toContain(" end");
        }

        expect(Math.max(...lengths)).toBeLessThanOrEqual(120);
    });

    test("previews raw files, components and inspected parts without serializing the backing buffer", () => {
        const bytes = Buffer.alloc(4096, 0xab);
        bytes.toJSON = () => {
            throw new TypeError("Unexpected full buffer serialization");
        };

        const raw = { files: [{ name: "data.bin", attachment: bytes }] };
        const view = new ReplyView([new AttachmentComponent(bytes, "data.bin")]);
        const inspected = new DiscordReplyRenderer().inspectEmbeds(view);

        for (const data of [raw, ReplyView.compose(raw), view, inspected.view]) {
            const log = DiscordUtil.formatMessageLog(data, 80, 250, { byteLimit: 3 });
            expect(log).toContain("data.bin");
            expect(log).toContain("ababab...");
            expect(log).toContain('"size":4096');
        }
    });

    test("keeps builder, component and generic text attachment previews equivalent", () => {
        const content = "π😀" + "x".repeat(10000);
        const [builder] = DiscordUtil.getFileAttach(content, "test.txt").files;
        expect(builder).toBeInstanceOf(AttachmentBuilder);

        const component = AttachmentComponent.fromText(content, "test.txt");
        const raw = { name: "test.txt", data: content };
        const binary = { name: "test.txt", attachment: Buffer.from(content) };

        const [reused] = DiscordUtil.getFileAttach(component.source, "test.txt").files;
        expect(reused.attachment).toBe(component.source);
        expect(AttachmentComponent.fromText(binary.attachment, binary.name).source).toBe(binary.attachment);

        for (const file of [builder, component, component.source, raw, binary]) {
            const log = DiscordUtil.formatMessageLog({ files: [file] }, 80, 250, { charLimit: 12 });
            expect(log).toContain('"size":10006');
            expect(log).toContain("π😀");
            expect(log).not.toContain("x".repeat(13));
        }
    });

    test("previews the selected range of buffers, typed arrays and data views", () => {
        const bytes = new Uint8Array([0x41, 0x42, 0x43, 0x44]);
        const buffer = Buffer.from(bytes.buffer, 1, 2);
        const range = bytes.subarray(1, 3);
        const view = new DataView(bytes.buffer, 1, 2);

        for (const file of [buffer, range, view]) {
            const log = DiscordUtil.formatMessageLog({ files: [file] });
            expect(log).toContain('"size":2');
            expect(log).toContain('"data":"4243"');
        }

        expect(DiscordUtil.formatMessageLog(bytes.buffer)).toContain('"data":"41424344"');
    });

    test("formats message logs with smart attachments and data serialization", () => {
        expect(DiscordUtil.formatMessageLog(null)).toBe(" none");
        expect(DiscordUtil.formatMessageLog("simple reply")).toBe(' "simple reply"');
        expect(DiscordUtil.formatMessageLog(["wrapped reply"])).toBe(' "wrapped reply"');

        const textContent = "Hello world\nSecond line",
            textAttach = new AttachmentBuilder(Buffer.from(textContent), {
                name: "sample.txt"
            });
        const textLog = DiscordUtil.formatMessageLog({ files: [textAttach] });
        expect(textLog).toContain("sample.txt");
        expect(textLog).toContain('"size":23');
        expect(textLog).toContain("Hello world\\nSecond line");
        expect(textLog).not.toContain('"preview"');

        const binaryAttach = new AttachmentBuilder(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]), {
            name: "image.png"
        });
        const binaryLog = DiscordUtil.formatMessageLog({ files: [binaryAttach] });
        expect(binaryLog).toContain("image.png");
        expect(binaryLog).toContain('"size":6');
        expect(binaryLog).toContain("89504e470001");
        expect(binaryLog).not.toContain('"preview"');

        const longText = "a".repeat(2500);
        const longTextAttach = new AttachmentBuilder(Buffer.from(longText), {
            name: "long.txt"
        });
        const longLog = DiscordUtil.formatMessageLog({ files: [longTextAttach] });
        expect(longLog).toContain('"size":2500');
        expect(longLog).toContain("more character");

        const longBytes = Buffer.alloc(300, 0xab);
        const longBinaryAttach = new AttachmentBuilder(longBytes, {
            name: "data.bin"
        });
        const longBinaryLog = DiscordUtil.formatMessageLog({ files: [longBinaryAttach] });
        expect(longBinaryLog).toContain('"size":300');
        expect(longBinaryLog).toContain("...");

        const embed = new EmbedBuilder().setDescription("test description");
        const embedLog = DiscordUtil.formatMessageLog(embed);
        expect(embedLog).toContain("test description");

        const jsonBufferAttach = {
            name: "image.png",
            attachment: { type: "Buffer", data: [0x89, 0x50, 0x4e, 0x47] }
        };
        const jsonBufferLog = DiscordUtil.formatMessageLog({ files: [jsonBufferAttach] });
        expect(jsonBufferLog).toContain("image.png");
        expect(jsonBufferLog).toContain('"size":4');
        expect(jsonBufferLog).toContain("89504e47");
        expect(jsonBufferLog).not.toContain('"type":"Buffer"');

        async function* stream() {
            yield "stream contents";
        }

        const streamLog = DiscordUtil.formatMessageLog({ files: [{ attachment: stream(), name: "stream.txt" }] });
        expect(streamLog).toContain('"data":"[stream]"');
        expect(streamLog).not.toContain("stream contents");

        const deferred = () => ({ stream: stream(), name: "stream.txt" });
        const deferredLog = DiscordUtil.formatMessageLog({ files: [{ attachment: deferred, name: "stream.txt" }] });
        expect(deferredLog).toContain('"data":"[stream]"');
    });
});
