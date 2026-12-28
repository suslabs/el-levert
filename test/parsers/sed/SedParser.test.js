import { describe, expect, test } from "vitest";

import SedParser from "../../../src/parsers/sed/SedParser.js";
import SedErrorTypes from "../../../src/parsers/sed/SedErrorTypes.js";
import ParserError from "../../../src/errors/ParserError.js";

describe("SedParser", () => {
    test("parses single and chained rules with optional trailing slashes and flags", () => {
        const [single, isSingle] = SedParser.parse("sed/foo/bar");
        expect(isSingle).toBe(true);
        expect(single).toHaveLength(1);
        expect(single[0][0].flags).toBe("iu");
        expect("FOO foo".replace(...single[0])).toBe("bar foo");

        const [emptyReplace] = SedParser.parse("sed/foo//");
        expect("foo bar".replace(...emptyReplace[0])).toBe(" bar");

        const [customDefault] = SedParser.parse("sed/foo/bar/", { defaultFlags: "g" });
        expect(customDefault[0][0].flags).toBe("gu");

        const [chained, chainedSingle] = SedParser.parse("sed/foo/bar/g   /BAZ/qux/m");
        expect(chainedSingle).toBe(false);
        expect(chained).toHaveLength(2);
        expect(chained[0][0].flags).toBe("gu");
        expect(chained[1][0].flags).toBe("mu");
    });

    test("preserves escaped backslashes while unescaping escaped slashes and codeblocks", () => {
        expect(SedParser._parsePattern("a\\/b")).toBe("a/b");
        expect(SedParser._parsePattern("a\\\\/b")).toBe("a\\\\/b");
        expect(SedParser._parsePattern("a\\\\\\/b")).toBe("a\\\\/b");
        expect(SedParser._parsePattern("a\\nb\\dc")).toBe("a\\nb\\dc");

        const [rules] = SedParser.parse("sed/`a\\/b`/`c\\\\\\/d`/`g`");
        expect(rules[0][0].source).toBe("a\\/b");
        expect(rules[0][0].flags).toBe("gu");
        expect(rules[0][1]).toBe("c\\\\/d");
    });

    test("rejects malformed inputs, trailing text, incomplete rules, and invalid flags or regexes", () => {
        for (const bad of [
            5,
            null,
            "hello",
            "sed/",
            "sed/foo/",
            "sed//bar/",
            "sed/foo/bar/ extra words",
            "sed/foo/bar /baz/",
            "sed/foo/bar/g/",
            "sed/foo/bar/ /a/b/g extra"
        ]) {
            expect(() => SedParser.parse(bad)).toThrow(ParserError);
            expect(() => SedParser.parse(bad)).toThrow(
                expect.objectContaining({
                    ref: expect.objectContaining({ code: SedErrorTypes.invalidInput })
                })
            );
        }

        for (const badRule of ["sed/foo/bar/ /invalid", "sed/foo/bar/ /"]) {
            expect(() => SedParser.parse(badRule)).toThrow(
                expect.objectContaining({
                    name: "ParserError",
                    ref: expect.objectContaining({ code: SedErrorTypes.invalidRule, i: 1 })
                })
            );
        }

        for (const badFlags of ["sed/foo/bar/zz", "sed/foo/bar/y"]) {
            expect(() => SedParser.parse(badFlags)).toThrow(
                expect.objectContaining({
                    name: "ParserError",
                    ref: expect.objectContaining({ code: SedErrorTypes.invalidFlags, i: undefined })
                })
            );
        }

        expect(() => SedParser.parse("sed/[/bar/")).toThrow(
            expect.objectContaining({
                name: "ParserError",
                ref: expect.objectContaining({ code: SedErrorTypes.invalidRegex, i: undefined })
            })
        );

        expect(() => SedParser.parse("sed/[/bar/ /foo/baz/")).toThrow(
            expect.objectContaining({
                name: "ParserError",
                ref: expect.objectContaining({ code: SedErrorTypes.invalidRegex, i: 0 })
            })
        );

        expect(() => SedParser.parse("sed/foo/bar/g /[/x")).toThrow(
            expect.objectContaining({
                name: "ParserError",
                ref: expect.objectContaining({ code: SedErrorTypes.invalidRegex, i: 1 })
            })
        );
    });
});
