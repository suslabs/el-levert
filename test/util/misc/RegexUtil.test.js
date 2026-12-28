import { describe, expect, test } from "vitest";

import RegexUtil from "../../../src/util/misc/RegexUtil.js";

describe("RegexUtil", () => {
    test("processes regex helpers", () => {
        expect(RegexUtil.escapeRegex("a+b?")).toBe("a\\+b\\?");
        expect(RegexUtil.escapeCharClass("a-]")).toBe("a\\-\\]");
        expect(RegexUtil.validFlags("gi")).toBe(true);
        expect(RegexUtil.validFlags("gg")).toBe(false);

        const match = /(?<nameA>alpha)|(?<nameB>beta)/.exec("beta");
        expect(RegexUtil.firstGroup(match, "name")).toBe("beta");
        expect(RegexUtil.firstGroup(null, "name")).toBeNull();
        expect(RegexUtil.firstGroup(/alpha/.exec("alpha"), "name")).toBeNull();
        expect(RegexUtil.wordStart("hello-world", 6)).toBe(true);
        expect(RegexUtil.wordEnd("hello", 4)).toBe(true);
        expect(RegexUtil.getMergedRegex([])).toBeNull();
        expect(RegexUtil.getMergedRegex([null, /dog/i]).source).toContain("dog");
        expect("rabbit".match(RegexUtil.getWordRegex("rabbit"))).toEqual(["rabbit"]);
        expect("cleveret rabbit".match(RegexUtil.getWordRegex(["leveret", "rabbit"]))).toEqual(["rabbit"]);
        expect(RegexUtil.getMergedRegex([/cat/g, /dog/i]).source).toContain("cat");
        expect(
            RegexUtil.multipleReplace("abc123", [
                [/[a-z]+/, "letters"],
                [/\d+/, value => `[${value}]`]
            ])
        ).toBe("letters[123]");
        expect(
            RegexUtil.multipleReplace("foo bar foo bar", [
                [/foo/, "FOO"],
                [/bar/g, "BAR"]
            ])
        ).toBe("FOO BAR foo BAR");
        expect(RegexUtil.multipleReplace("abc123def", [[/(?<=abc)\d+/, "XYZ"]])).toBe("abcXYZdef");
        expect(RegexUtil.multipleReplace("abc", [[/^/g, "> "]])).toBe("> abc");
        expect(RegexUtil.multipleReplace("a\nb", [[/^/gm, "> "]])).toBe("> a\n> b");
        expect(RegexUtil.multipleReplace("ab", [[/$/g, "!"]])).toBe("ab!");
        expect(RegexUtil.multipleReplace("ab", [[/a*/g, "X"]])).toBe("XXbX");
        expect(RegexUtil.multipleReplace("😀x", [[/^/gu, "> "]])).toBe("> 😀x");
        expect(
            RegexUtil.multipleReplace("a\nb", [
                [/^/gm, "> "],
                [/b/g, "B"]
            ])
        ).toBe("> a\n> B");
        expect(
            RegexUtil.multipleReplace("ab", [
                [/a*/g, "X"],
                [/b/g, "B"]
            ])
        ).toBe("XXBX");
        expect(RegexUtil.multipleReplace("😀x", [[/(?=[\s\S])/gu, "|"]])).toBe("|😀|x");
        expect(RegexUtil.multipleReplace("😀x", [[/(?=[\s\S])/gv, "|"]])).toBe("|😀|x");
        expect(
            RegexUtil.multipleReplace("😀", [
                [/(?=[\s\S])/g, "|"],
                [/😀/gu, "X"]
            ])
        ).toBe("|X");
        expect(
            RegexUtil.multipleReplace("foo", [
                [/(foo)/, "$12"],
                [/missing/, "x"]
            ])
        ).toBe("foo2");
        expect(
            RegexUtil.multipleReplace("foo", [
                [/(foo)/, "$10 $23"],
                [/missing/, "x"]
            ])
        ).toBe("foo0 $23");
        expect(RegexUtil.templateReplace("Hi {{ name }} and \\{{ skip }}", { name: "Alex" })).toBe(
            "Hi Alex and \\{{ skip }}"
        );
        expect(RegexUtil.templateReplace("{{constructor}} {{missing}}", {})).toBe("{{constructor}} {{missing}}");
    });
});
