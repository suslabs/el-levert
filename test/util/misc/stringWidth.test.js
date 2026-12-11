import { expect, test } from "vitest";

import { graphemeWidth, graphemes, stringWidth } from "../../../src/util/misc/stringWidth.js";

test.each([
    ["plain ASCII", 11],
    ["界Ａ𠀀", 6],
    ["e\u0301", 1],
    ["\u0301\u200b", 0],
    ["α·", 2],
    ["🇷🇴👩‍🔬1️⃣1⃣", 8],
    ["❤︎❤️", 3],
    ["한글", 4],
    ["ｶﾞ", 2],
    ["\x1b[31m色\x1b[0m\x00", 2]
])("measures terminal cells for %j", (text, width) => {
    expect(stringWidth(text)).toBe(width);
});

test("keeps cluster boundaries available for wrapping before measuring again", () => {
    const parts = Array.from(graphemes("e\u0301界👩‍🔬"));

    expect(parts).toEqual(["é", "界", "👩‍🔬"]);
    expect(parts.map(graphemeWidth)).toEqual([1, 2, 2]);
});
