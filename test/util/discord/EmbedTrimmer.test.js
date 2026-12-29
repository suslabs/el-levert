import { describe, expect, test } from "vitest";

import { fmt, richBlock, TextFormats } from "../../../src/structures/text/format.js";

import EmbedDescription from "../../../src/client/reply/EmbedDescription.js";
import EmbedLimits from "../../../src/util/discord/EmbedLimits.js";
import EmbedMeasurer from "../../../src/util/discord/EmbedMeasurer.js";
import EmbedTrimmer from "../../../src/util/discord/EmbedTrimmer.js";

describe("EmbedTrimmer", () => {
    test("allocates shared char and line budgets in priority order (chrome -> description -> fields)", () => {
        const embed = {
            author: { name: "Author name" },
            title: "Embed title",
            footer: { text: "Footer line 1\nFooter line 2" },
            description: "desc line 1\ndesc line 2\ndesc line 3\ndesc line 4",
            fields: [
                { name: "f1", value: "v1 line 1\nv1 line 2" },
                { name: "f2", value: "v2 line 1\nv2 line 2" },
                { name: "f3", value: "v3 line 1\nv3 line 2" }
            ]
        };

        const trimmed = EmbedTrimmer.trim(embed, 80, 8);
        expect(EmbedMeasurer.checkLimits(trimmed, { total: 80, totalLines: 8 })).toBe(false);
        expect(trimmed.author.name).toBe("Author name");
        expect(trimmed.title).toBe("Embed title");
        expect(trimmed.footer.text).toBe("Footer line 1\nFooter line 2");
        expect(trimmed.fields).toBeUndefined();
    });

    test("shrinks chrome and drops footerless timestamp when budgets are exhausted", () => {
        const chromeHeavy = {
            author: { name: "A".repeat(30) },
            title: "T".repeat(30),
            footer: { text: "F".repeat(50) },
            description: "should be dropped"
        };

        const trimmed = EmbedTrimmer.trim(chromeHeavy, 50, 2);
        expect(EmbedMeasurer.checkLimits(trimmed, { total: 50, totalLines: 2 })).toBe(false);
        expect(trimmed.author.name).toBe("A".repeat(30));
        expect(trimmed.title.length).toBe(20);
        expect(trimmed.footer).toBeUndefined();
        expect(trimmed.description).toBeUndefined();

        const withTs = {
            title: "Line 1",
            timestamp: new Date(0).toISOString()
        };

        const tsDropped = EmbedTrimmer.trim(withTs, 50, 1);
        expect(EmbedMeasurer.checkLimits(tsDropped, { total: 50, totalLines: 1 })).toBe(false);
        expect(tsDropped.title).toBe("Line 1");
        expect(tsDropped.timestamp).toBeUndefined();
    });

    test("keeps leading fields, trims partially fitting field value, and drops only overflow fields", () => {
        const embed = {
            description: "intro",
            fields: [
                { name: "First", value: "aaaa" },
                { name: "Second", value: "bbbbbbbbbbbbbbbbbbbb" },
                { name: "Third", value: "cccc" }
            ]
        };

        const trimmed = EmbedTrimmer.trim(embed, 30, null);
        expect(EmbedMeasurer.checkLimits(trimmed, { total: 30 })).toBe(false);
        expect(trimmed.fields).toHaveLength(2);
        expect(trimmed.fields[0]).toEqual({ name: "First", value: "aaaa" });
        expect(trimmed.fields[1].name).toBe("Second");
        expect(trimmed.fields[1].value.length).toBeLessThan(20);

        const inlineEmbed = {
            fields: [
                { name: "I1", value: "a\nb", inline: true },
                { name: "I2", value: "c\nd", inline: true },
                { name: "I3", value: "e\nf", inline: true },
                { name: "Row2", value: "g\nh", inline: true }
            ]
        };

        const inlineTrimmed = EmbedTrimmer.trim(inlineEmbed, 100, 3);
        expect(EmbedMeasurer.checkLimits(inlineTrimmed, { total: 100, totalLines: 3 })).toBe(false);
        expect(inlineTrimmed.fields).toHaveLength(3);
    });

    test("preserves EmbedDescription suffixes and tolerates icon-only author/footer", () => {
        const original = {
            author: { name: "A".repeat(20) },
            footer: { text: "F".repeat(20) },
            description: new EmbedDescription("line1\nline2\nline3\nline4", "[Link](https://example.com)")
        };

        const snapshot = { ...original };
        const trimmed = EmbedTrimmer.trim(original, 85, 6, { maxTotal: 75 });

        expect(original).toEqual(snapshot);
        expect(trimmed.description).toContain("[Link](https://example.com)");
        expect(EmbedMeasurer.checkLimits(trimmed, { total: 75, totalLines: 6 })).toBe(false);

        const unnormalized = new EmbedDescription(
            richBlock(TextFormats.discord, "hello world"),
            fmt`[Jump](https://example.com)`,
            { fallback: "\u200b" }
        );
        expect(EmbedTrimmer.trim({ description: unnormalized }, 20, null).description).toContain("Jump");

        const iconOnly = EmbedTrimmer.trim(
            {
                author: { icon_url: "https://example.com/a.png" },
                footer: { icon_url: "https://example.com/f.png" },
                description: "hi"
            },
            100,
            null
        );
        expect(iconOnly.description).toBe("hi");
        expect(iconOnly.author).toEqual({ icon_url: "https://example.com/a.png" });
        expect(iconOnly.footer).toEqual({ icon_url: "https://example.com/f.png" });

        const overFieldLimits = EmbedTrimmer.trim(
            {
                fields: [{ name: "n".repeat(300), value: "v".repeat(1200) }]
            },
            2000,
            null
        );
        expect(overFieldLimits.fields).toHaveLength(1);
        expect(overFieldLimits.fields[0].name.length).toBe(EmbedLimits.fieldName);
        expect(overFieldLimits.fields[0].value.length).toBe(EmbedLimits.fieldValue);
    });
});
