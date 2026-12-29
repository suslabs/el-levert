import { describe, expect, test } from "vitest";

import MessageLimitTypes from "../../../../src/client/reply/MessageLimitTypes.js";
import EmbedDescription from "../../../../src/client/reply/EmbedDescription.js";
import LimitConfig from "../../../../src/client/reply/limits/LimitConfig.js";
import FileLimiter from "../../../../src/client/reply/limits/FileLimiter.js";
import ContentLimiter from "../../../../src/client/reply/limits/ContentLimiter.js";
import EmbedLimiter from "../../../../src/client/reply/limits/EmbedLimiter.js";
import MessageLimiter from "../../../../src/client/reply/limits/MessageLimiter.js";
import EmbedMeasurer from "../../../../src/util/discord/EmbedMeasurer.js";

import HandlerError from "../../../../src/errors/HandlerError.js";

describe("MessageLimiter", () => {
    test("enforces aggregate char and line limits across multiple embeds in trim mode and warns when unfittable", () => {
        const config = new LimitConfig({
            outCharLimit: 2000,
            outLineLimit: 20,
            embedCharLimit: 4096,
            embedLineLimit: 6
        });

        const configLimits = config.resolve(true, MessageLimitTypes.trim);
        const fits = MessageLimiter.apply(
            {
                embeds: [{ description: "1\n2\n3\n4" }, { description: "a\nb\nc\nd" }]
            },
            configLimits,
            { limitType: MessageLimitTypes.trim }
        );

        expect(fits.embeds).toHaveLength(2);
        const totalLines = fits.embeds.reduce(
            (sum, embed) => sum + EmbedMeasurer.getSize(embed, { count: "lines" }),
            0
        );
        expect(totalLines).toBeLessThanOrEqual(6);

        const lineExhausted = MessageLimiter.apply(
            {
                embeds: [{ description: "1\n2\n3\n4\n5\n6" }, { title: "overflow" }]
            },
            configLimits,
            { limitType: MessageLimitTypes.trim }
        );
        expect(lineExhausted.embeds).toBeUndefined();
        expect(lineExhausted.content).toContain("too many newlines together");

        const defaultLimits = config.resolve(false, MessageLimitTypes.trim);
        const charExhausted = MessageLimiter.apply(
            {
                embeds: [{ description: "a".repeat(4000) }, { description: "b".repeat(2000) }, { title: "third" }]
            },
            defaultLimits,
            { limitType: MessageLimitTypes.trim }
        );
        expect(charExhausted.embeds).toBeUndefined();
        expect(charExhausted.content).toContain("6000");

        const imageFitsAtZeroBudget = MessageLimiter.apply(
            {
                embeds: [
                    { description: "a".repeat(4000) },
                    { description: "b".repeat(2000) },
                    { image: { url: "https://example.com/img.png" } }
                ]
            },
            defaultLimits,
            { limitType: MessageLimitTypes.trim }
        );
        expect(imageFitsAtZeroBudget.embeds).toHaveLength(3);
        expect(imageFitsAtZeroBudget.embeds[2]).toEqual({ image: { url: "https://example.com/img.png" } });

        expect(() =>
            MessageLimiter.apply(
                {
                    embeds: [{ description: "1\n2\n3\n4\n5\n6" }, { title: "overflow" }]
                },
                configLimits,
                { limitType: MessageLimitTypes.trim, throwOnFailure: true }
            )
        ).toThrow(HandlerError);
    });

    test("warns when embed count exceeds 10 in trim mode and handles unset config limits cleanly", () => {
        const config = new LimitConfig({});
        const limits = config.resolve(true, MessageLimitTypes.trim);
        const embeds = Array.from({ length: 11 }, (_, i) => ({ title: `E${i}` }));

        const res = MessageLimiter.apply({ embeds }, limits, { limitType: MessageLimitTypes.trim });
        expect(res.embeds).toBeUndefined();
        expect(res.content).toContain("at most 10 embeds");

        const trimmed = MessageLimiter.apply({ embeds: [{ title: "ok", description: "line 1\nline 2" }] }, limits, {
            limitType: MessageLimitTypes.trim
        });
        expect(trimmed.embeds).toEqual([{ title: "ok", description: "line 1\nline 2" }]);
        expect(MessageLimiter.shouldThrow()).toBe(false);
    });

    test("supports LimitConfig update/resolve and none, error, and file limit modes", () => {
        const config = new LimitConfig({
            outCharLimit: 100,
            outLineLimit: 5,
            embedCharLimit: 200,
            embedLineLimit: 8,
            maxFileSize: 1024
        });

        config.update({ outCharLimit: 120 });
        expect(config.resolve(true)).toEqual({
            content: { chars: 120, lines: 5 },
            embed: { chars: 200, lines: 8 },
            file: { maxBytes: 1024 }
        });
        expect(config.resolve(false)).toEqual({
            content: { chars: 2000, lines: null },
            embed: { chars: 4096, lines: null },
            file: { maxBytes: 1024 }
        });
        expect(config.resolve(true, MessageLimitTypes.none)).toEqual({
            content: { chars: null, lines: null },
            embed: { chars: null, lines: null },
            file: { maxBytes: 1024 }
        });

        const noneRes = MessageLimiter.apply(
            { content: "@everyone " + "x".repeat(300), embeds: [{ description: "y".repeat(300) }] },
            config.resolve(true, MessageLimitTypes.none),
            { limitType: MessageLimitTypes.none }
        );
        expect(noneRes.content.startsWith("\\@everyone")).toBe(true);
        expect(noneRes.embeds[0].description).toHaveLength(300);

        const noneHardLimitRes = MessageLimiter.apply(
            {
                embeds: [
                    { description: "y".repeat(2100) },
                    { description: "y".repeat(2100) },
                    { description: "y".repeat(2100) }
                ]
            },
            config.resolve(true, MessageLimitTypes.none),
            { limitType: MessageLimitTypes.none }
        );
        expect(noneHardLimitRes.embeds).toBeUndefined();
        expect(noneHardLimitRes.content).toContain("6300 / 6000");

        const errorRes = MessageLimiter.apply(
            { embeds: [{ description: "y".repeat(250) }] },
            config.resolve(true, MessageLimitTypes.error),
            { limitType: MessageLimitTypes.error }
        );
        expect(errorRes.content).toContain("Embed");

        const fileRes = MessageLimiter.apply(
            { embeds: [{ description: "y".repeat(250) }] },
            config.resolve(true, MessageLimitTypes.file),
            { limitType: MessageLimitTypes.file }
        );
        expect(fileRes.files).toHaveLength(1);
        expect(fileRes.files[0].name).toBe("embed.txt");
    });

    test("keeps FileLimiter, ContentLimiter, and EmbedLimiter pure and validates overflow counts and bytes", () => {
        const fileLimits = { maxBytes: 20 };
        const existing = Object.freeze([{ name: "a.txt", attachment: Buffer.from("12345") }]);

        const valid = FileLimiter.validate(existing, fileLimits);
        expect(valid.error).toBeNull();
        expect(valid.size).toBe(5);

        const appended = FileLimiter.append(valid.files, valid.size, [{ data: "67890", name: "b.txt" }], fileLimits);
        expect(appended.error).toBeNull();
        expect(appended.files).toHaveLength(2);
        expect(appended.size).toBe(10);
        expect(existing).toHaveLength(1);

        const fullFiles = Array.from({ length: 10 }, (_, i) => ({ name: `f${i}.txt`, attachment: Buffer.from("x") }));
        const tooMany = FileLimiter.append(fullFiles, 10, [{ data: "x", name: "extra.txt" }], fileLimits);
        expect(tooMany.error).toContain("at most 10 files");

        const tooLarge = FileLimiter.append(
            valid.files,
            valid.size,
            [{ data: "x".repeat(25), name: "big.txt" }],
            fileLimits
        );
        expect(tooLarge.error).toContain("20 B");

        const contentOverflow = ContentLimiter.apply("abcdef", { chars: 4, lines: null }, MessageLimitTypes.file);
        expect(contentOverflow).toEqual({
            content: null,
            overflow: { data: "abcdef", name: "message.txt" },
            error: null
        });

        const embedLimits = { chars: 10, lines: 2 };
        expect(EmbedLimiter.inspect([], embedLimits)).toBe(false);
        expect(EmbedLimiter.inspect([{ description: "ok" }], embedLimits)).toBe(false);
        expect(EmbedLimiter.inspect([{ description: new EmbedDescription("1\n2", "3") }], embedLimits)).toBe(true);

        const multiFile = EmbedLimiter.apply(
            [{ description: "ok" }, { description: "x".repeat(20) }],
            embedLimits,
            MessageLimitTypes.file
        );
        expect(multiFile.error).toBeNull();
        expect(multiFile.embeds).toEqual([{ description: "ok" }]);
        expect(multiFile.overflow).toHaveLength(1);
        expect(multiFile.overflow[0].name).toBe("embed 2.txt");
    });
});
