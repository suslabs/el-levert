import { describe, expect, test } from "vitest";

import UnicodeUtil from "../../../src/util/misc/UnicodeUtil.js";

describe("UnicodeUtil", () => {
    test("identifies codepoints, surrogate ranges, and astral values", () => {
        expect(UnicodeUtil.getCodepoint("A")).toBe(0x41);
        expect(UnicodeUtil.getCodepoint("😀")).toBe(0x1f600);
        expect(UnicodeUtil.getCodepoint("a😀", 1)).toBe(0x1f600);
        expect(UnicodeUtil.getCodepoint("a", 1)).toBeUndefined();

        expect(UnicodeUtil.isHighSurrogate(0xd800)).toBe(true);
        expect(UnicodeUtil.isHighSurrogate(0xdb80)).toBe(true);
        expect(UnicodeUtil.isHighSurrogate(0xdbff)).toBe(true);
        expect(UnicodeUtil.isHighSurrogate(0xdc00)).toBe(false);
        expect(UnicodeUtil.isHighSurrogate("😀"[0])).toBe(true);
        expect(UnicodeUtil.isHighSurrogate("😀"[1])).toBe(false);

        expect(UnicodeUtil.isLowSurrogate(0xdc00)).toBe(true);
        expect(UnicodeUtil.isLowSurrogate(0xdfff)).toBe(true);
        expect(UnicodeUtil.isLowSurrogate(0xdbff)).toBe(false);
        expect(UnicodeUtil.isLowSurrogate("😀"[1])).toBe(true);
        expect(UnicodeUtil.isLowSurrogate("😀"[0])).toBe(false);

        expect(UnicodeUtil.isSurrogate(0xd800)).toBe(true);
        expect(UnicodeUtil.isSurrogate(0xdb90)).toBe(true);
        expect(UnicodeUtil.isSurrogate(0xdfff)).toBe(true);
        expect(UnicodeUtil.isSurrogate(0x0041)).toBe(false);
        expect(UnicodeUtil.isSurrogate("a")).toBe(false);

        expect(UnicodeUtil.isAstral(0xffff)).toBe(false);
        expect(UnicodeUtil.isAstral(0x10000)).toBe(true);
        expect(UnicodeUtil.isAstral(0x1f600)).toBe(true);
        expect(UnicodeUtil.isAstral(undefined)).toBe(false);
    });

    test("computes codepoint steps and advances indices cleanly", () => {
        const str = "aé😀\ud83d";

        expect(UnicodeUtil.codepointStep(str, 0)).toBe(1);
        expect(UnicodeUtil.codepointStep(str, 1)).toBe(1);
        expect(UnicodeUtil.codepointStep(str, 2)).toBe(2);
        expect(UnicodeUtil.codepointStep(str, 3)).toBe(1);
        expect(UnicodeUtil.codepointStep(str, 4)).toBe(1);
        expect(UnicodeUtil.codepointStep(str, str.length)).toBe(1);

        expect(UnicodeUtil.advanceIndex(str, 2, true)).toBe(4);
        expect(UnicodeUtil.advanceIndex(str, 2, false)).toBe(3);
        expect(UnicodeUtil.advanceIndex(str, 0, true)).toBe(1);
        expect(UnicodeUtil.advanceIndex(str, str.length, true)).toBe(str.length + 1);
    });

    test("extracts the last full character or lone surrogate", () => {
        expect(UnicodeUtil.getLastChar("")).toEqual({ char: "", idx: 0 });
        expect(UnicodeUtil.getLastChar("abc")).toEqual({ char: "c", idx: 2 });
        expect(UnicodeUtil.getLastChar("a😀")).toEqual({ char: "😀", idx: 1 });
        expect(UnicodeUtil.getLastChar("a\ude00")).toEqual({ char: "\ude00", idx: 1 });
        expect(UnicodeUtil.getLastChar("a\ud83d")).toEqual({ char: "\ud83d", idx: 1 });
    });

    test("slices without splitting valid surrogate pairs while keeping lone surrogates intact", () => {
        const str = "a😀b";

        expect(UnicodeUtil.sliceSafe(str, 0, 4)).toBe("a😀b");
        expect(UnicodeUtil.sliceSafe(str, 0, 2)).toBe("a");
        expect(UnicodeUtil.sliceSafe(str, 0, 3)).toBe("a😀");
        expect(UnicodeUtil.sliceSafe(str, 2, 4)).toBe("b");
        expect(UnicodeUtil.sliceSafe(str, 1, 3)).toBe("😀");
        expect(UnicodeUtil.sliceSafe(str, -2)).toBe("b");
        expect(UnicodeUtil.sliceSafe(str, 0, -2)).toBe("a");
        expect(UnicodeUtil.sliceSafe(str, -10, 10)).toBe("a😀b");
        expect(UnicodeUtil.sliceSafe(str, 3, 1)).toBe("");
        expect(UnicodeUtil.sliceSafe(str, 1, 2)).toBe("");
        expect(UnicodeUtil.sliceSafe(str, 2, 3)).toBe("");

        const lone = "a\ud83db\ude00c";
        expect(UnicodeUtil.sliceSafe(lone, 0, 2)).toBe("a\ud83d");
        expect(UnicodeUtil.sliceSafe(lone, 3, 5)).toBe("\ude00c");
    });
});
