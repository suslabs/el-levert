import RE2 from "re2";
import { describe, expect, test, vi } from "vitest";

import RegexUtil from "../../../src/util/misc/RegexUtil.js";
import UtilError from "../../../src/errors/UtilError.js";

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
        expect(RegexUtil.templateReplace("Hi {{ name }} and \\{{ skip }}", { name: "Alex" })).toBe(
            "Hi Alex and \\{{ skip }}"
        );
        expect(RegexUtil.templateReplace("{{constructor}} {{missing}}", {})).toBe("{{constructor}} {{missing}}");
    });

    test("performs parallel multipleReplace by default with edge-case fidelity", () => {
        expect(RegexUtil.multipleReplace("hello", [])).toBe("hello");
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
        expect(
            RegexUtil.multipleReplace(
                "foo bar",
                [
                    [/foo/g, "bar"],
                    [/bar/g, "foo"]
                ],
                { sequential: false }
            )
        ).toBe("bar foo");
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
            RegexUtil.multipleReplace("😀x", [
                [new RE2("", "g"), "|"],
                [new RE2("x", "g"), "X"]
            ])
        ).toBe("|😀|X|");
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
    });

    test("handles mixed RegExp/RE2, named groups, replacer groups, sticky rules, and cached matches", () => {
        expect(
            RegexUtil.multipleReplace("foo bar", [
                [/foo/g, "FOO"],
                [new RE2("bar", "g"), "BAR"]
            ])
        ).toBe("FOO BAR");

        const seen = [];
        expect(
            RegexUtil.multipleReplace("a1 c", [
                [
                    /(?<letter>[a-z])(?<digit>\d)/g,
                    (full, letter, digit, offset, str, groups) => {
                        seen.push({ full, letter, digit, offset, str, groups });
                        return 42;
                    }
                ],
                [/c/, () => undefined]
            ])
        ).toBe("42 undefined");
        expect(seen[0].groups).toEqual({ letter: "a", digit: "1" });

        expect(
            RegexUtil.multipleReplace("foo", [
                [/(?<word>foo)/, "$<word>-$<missing>-$<toString>"],
                [/bar/, "x"]
            ])
        ).toBe("foo--");
        expect(
            RegexUtil.multipleReplace("foo", [
                [/(foo)/, "$<x>"],
                [/bar/, "x"]
            ])
        ).toBe("$<x>");

        expect(
            RegexUtil.multipleReplace("ba", [
                [/b/g, "B"],
                [/a/gy, "A"]
            ])
        ).toBe("Ba");
        expect(
            RegexUtil.multipleReplace("aaab", [
                [/a/y, "X"],
                [/b/g, "B"]
            ])
        ).toBe("XaaB");
        expect(
            RegexUtil.multipleReplace("😀x", [
                [/(?=[\s\S])/guy, "|"],
                [/x/g, "X"]
            ])
        ).toBe("|😀|X");

        expect(
            RegexUtil.multipleReplace("xx123yy123", [
                [/xx/g, "AA"],
                [/(?<=12)3/g, "THREE"],
                [/yy/g, "BB"]
            ])
        ).toBe("AA12THREEBB12THREE");

        const first = /foo/g,
            second = /bar/g;

        first.lastIndex = 5;
        second.lastIndex = 2;

        expect(
            RegexUtil.multipleReplace("foo bar", [
                [first, "FOO"],
                [second, "BAR"]
            ])
        ).toBe("FOO BAR");
        expect(first.lastIndex).toBe(5);
        expect(second.lastIndex).toBe(2);
    });

    test("supports sequential multipleReplace without mutating caller regex lastIndex", () => {
        expect(
            RegexUtil.multipleReplace(
                "foo",
                [
                    [/foo/g, "bar"],
                    [/bar/g, "baz"]
                ],
                { sequential: true }
            )
        ).toBe("baz");
        expect(
            RegexUtil.multipleReplace(
                "foo bar",
                [
                    [/foo/g, "bar"],
                    [/bar/g, "foo"]
                ],
                { sequential: true }
            )
        ).toBe("foo foo");
        expect(
            RegexUtil.multipleReplace(
                "foo foo bar",
                [
                    [/foo/, "bar"],
                    [/bar/g, match => match.toUpperCase()]
                ],
                { sequential: true }
            )
        ).toBe("BAR foo BAR");
        expect(
            RegexUtil.multipleReplace(
                "foo bar",
                [
                    [/foo/g, null],
                    [/bar/g, undefined]
                ],
                { sequential: true }
            )
        ).toBe(" ");
        expect(
            RegexUtil.multipleReplace(
                "foo",
                [
                    [new RE2("foo", "g"), "bar"],
                    [new RE2("bar", "g"), "baz"]
                ],
                { sequential: true }
            )
        ).toBe("baz");

        const re = /a/g;
        re.lastIndex = 3;
        expect(RegexUtil.multipleReplace("aba", [[re, "X"]], { sequential: true })).toBe("XbX");
        expect(re.lastIndex).toBe(3);

        const sticky = /a/y;
        sticky.lastIndex = 2;
        expect(RegexUtil.multipleReplace("aba", [[sticky, "X"]], { sequential: true })).toBe("Xba");
        expect(sticky.lastIndex).toBe(2);

        expect(RegexUtil.multipleReplace("abc", [], { sequential: true })).toBe("abc");

        expect(() =>
            RegexUtil.multipleReplace(
                "aa",
                [
                    [/a/g, "aa"],
                    [/a/g, "aa"],
                    [/a/g, "aa"]
                ],
                { sequential: true, maxLength: 10 }
            )
        ).toThrow(UtilError);

        expect(() =>
            RegexUtil.multipleReplace(
                "aa bb",
                [
                    [/a/g, "xxxxxx"],
                    [/b/g, "yyyyyy"]
                ],
                { sequential: false, maxLength: 10 }
            )
        ).toThrow(UtilError);

        const singleSpy = vi.fn(() => "xxxxxx");
        expect(() => RegexUtil.multipleReplace("aaaa", [[/a/g, singleSpy]], { maxLength: 10 })).toThrow(UtilError);
        expect(singleSpy).toHaveBeenCalledTimes(2);

        const seqSpy = vi.fn(() => "xxxxxx");
        expect(() =>
            RegexUtil.multipleReplace(
                "aaaa",
                [
                    [/a/g, seqSpy],
                    [/x/g, "y"]
                ],
                { sequential: true, maxLength: 10 }
            )
        ).toThrow(UtilError);
        expect(seqSpy).toHaveBeenCalledTimes(2);
    });
});
