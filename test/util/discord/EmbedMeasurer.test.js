import { describe, expect, test } from "vitest";

import CountTypes from "../../../src/util/CountTypes.js";
import EmbedCountAreas from "../../../src/util/EmbedCountAreas.js";
import EmbedDescription from "../../../src/client/reply/EmbedDescription.js";
import EmbedLimits from "../../../src/util/discord/EmbedLimits.js";
import EmbedMeasurer from "../../../src/util/discord/EmbedMeasurer.js";

describe("EmbedMeasurer", () => {
    test("detects empty embeds and resolves EmbedDescription text", () => {
        expect(EmbedMeasurer.isEmpty(null)).toBe(true);
        expect(EmbedMeasurer.isEmpty({})).toBe(true);
        expect(EmbedMeasurer.isEmpty({ description: "" })).toBe(true);
        expect(EmbedMeasurer.isEmpty({ description: new EmbedDescription("", null) })).toBe(true);
        expect(EmbedMeasurer.isEmpty({ title: "Hi" })).toBe(false);
        expect(EmbedMeasurer.isEmpty({ image: { url: "https://example.com/a.png" } })).toBe(false);
        expect(EmbedMeasurer.isEmpty({ thumbnail: { url: "https://example.com/t.png" } })).toBe(false);
        expect(EmbedMeasurer.isEmpty({ timestamp: new Date(0).toISOString() })).toBe(false);
        expect(EmbedMeasurer.isEmpty({ timestamp: new Date(0) })).toBe(false);

        const desc = new EmbedDescription("body", "suffix");
        expect(EmbedMeasurer.getDescriptionText({ description: desc })).toBe("body\n\nsuffix");
    });

    test("counts chars and lines with consistent timestamp and inline-row rules", () => {
        const ts = new Date(0).toISOString();

        const withFooter = {
            author: { name: "Author" },
            title: "Title",
            description: "Line 1\nLine 2",
            footer: { text: "Footer" },
            timestamp: ts
        };

        const chars = EmbedMeasurer.getComponentsSize(withFooter, { count: CountTypes.chars });
        expect(chars.timestamp).toBe(0);
        expect(chars.total).toBe("Author".length + "Title".length + "Line 1\nLine 2".length + "Footer".length);

        const linesWithFooter = EmbedMeasurer.getComponentsSize(withFooter, { count: CountTypes.lines });
        expect(linesWithFooter.timestamp).toBe(0);
        expect(linesWithFooter.total).toBe(1 + 1 + 2 + 1);

        const withoutFooter = {
            title: "Title",
            description: "",
            timestamp: new Date(0)
        };

        const linesWithoutFooter = EmbedMeasurer.getComponentsSize(withoutFooter, { count: CountTypes.lines });
        expect(linesWithoutFooter.description).toBe(0);
        expect(linesWithoutFooter.timestamp).toBe(1);
        expect(linesWithoutFooter.total).toBe(2);

        const inlineEmbed = {
            fields: [
                { name: "f1", value: "a\nb", inline: true },
                { name: "f2", value: "a\nb\nc", inline: true },
                { name: "f3", value: "a", inline: true },
                { name: "f4", value: "row2", inline: true }
            ]
        };

        const inlineLines = EmbedMeasurer.getComponentsSize(inlineEmbed, { count: CountTypes.lines });
        expect(inlineLines.fields.map(field => field.total)).toEqual([3, 1, 0, 2]);
        expect(inlineLines.total).toBe(6);
    });

    test("supports EmbedCountAreas, URL counting, overSizeLimit, and invalid area errors", () => {
        const embed = {
            author: { name: "A", icon_url: "https://example.com/a.png" },
            title: "T",
            url: "https://example.com",
            description: "D",
            fields: [{ name: "n", value: "v" }],
            footer: { text: "F", icon_url: "https://example.com/f.png" }
        };

        const withUrls = EmbedMeasurer.getComponentsSize(embed, { count: CountTypes.chars, urls: true });
        expect(withUrls.urls).toBeDefined();
        expect(withUrls.total).toBeGreaterThan(EmbedMeasurer.getSize(embed, { count: CountTypes.chars }));

        expect(EmbedMeasurer.getSize(embed, { areas: EmbedCountAreas.body })).toBe(1);
        expect(() => EmbedMeasurer.getComponentsSize(embed, { areas: ["invalid"] })).toThrow();
        expect(EmbedMeasurer.getComponentsSize(null).total).toBe(0);

        expect(EmbedMeasurer.overSizeLimit(null, 1, 1)).toBe(false);
        expect(EmbedMeasurer.overSizeLimit({ description: "abc\ndef\nghi" }, 5, 2)).toEqual([11, 3]);
        expect(EmbedMeasurer.overSizeLimit({ description: "ok" }, 5, 2)).toBe(false);
    });

    test("checks per-component, total char, and total line limits", () => {
        expect(EmbedMeasurer.checkLimits(null)).toBe(false);
        expect(EmbedMeasurer.checkLimits({ description: "ok" })).toBe(false);

        expect(
            EmbedMeasurer.checkLimits({
                fields: [{ name: "Valid", value: "a".repeat(EmbedLimits.fieldValue + 1) }]
            })
        ).toEqual({
            fields: [{ index: 0, value: [EmbedLimits.fieldValue + 1, EmbedLimits.fieldValue] }]
        });

        expect(
            EmbedMeasurer.checkLimits({
                fields: [{ name: "a".repeat(EmbedLimits.fieldName + 1), value: "Valid" }]
            })
        ).toEqual({
            fields: [{ index: 0, name: [EmbedLimits.fieldName + 1, EmbedLimits.fieldName] }]
        });

        expect(
            EmbedMeasurer.checkLimits({
                fields: Array(EmbedLimits.fields + 1).fill({ name: "f", value: "v" })
            })
        ).toEqual({
            fieldsCount: [EmbedLimits.fields + 1, EmbedLimits.fields]
        });

        expect(
            EmbedMeasurer.checkLimits(
                {
                    title: "T",
                    description: "1\n2",
                    footer: { text: "F" }
                },
                { total: 100, totalLines: 3 }
            )
        ).toEqual({
            totalLines: [4, 3]
        });

        expect(
            EmbedMeasurer.checkLimits({ description: new EmbedDescription("hello", "world") }, { total: 5 })
        ).toMatchObject({
            total: [12, 5]
        });
    });
});
