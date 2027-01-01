import { describe, expect, test } from "vitest";

import SedParser from "../../../src/parsers/sed/SedParser.js";
import { SedCommands } from "../../../src/parsers/sed/SedCommands.js";
import SedErrorTypes from "../../../src/parsers/sed/SedErrorTypes.js";
import { SedModes, sedFlagModes } from "../../../src/parsers/sed/SedModes.js";
import ParserError from "../../../src/errors/ParserError.js";

describe("SedParser", () => {
    test("detects sed/rep slash and space prefixes and help invocations", () => {
        expect(SedParser.hasPrefix("sed/foo/bar")).toBe(true);
        expect(SedParser.hasPrefix("sed/")).toBe(true);
        expect(SedParser.hasPrefix("SED/foo/bar")).toBe(true);
        expect(SedParser.hasPrefix("sed foo/bar")).toBe(true);
        expect(SedParser.hasPrefix("sed   foo/bar/g")).toBe(true);
        expect(SedParser.hasPrefix("rep/foo/bar")).toBe(true);
        expect(SedParser.hasPrefix("rep/")).toBe(true);
        expect(SedParser.hasPrefix("REP/foo/bar")).toBe(true);
        expect(SedParser.hasPrefix("rep foo/bar")).toBe(true);
        expect(SedParser.hasPrefix("rep hello world/hi there")).toBe(true);

        expect(SedParser.getCommand("sed/foo/bar")).toBe(SedCommands.sed);
        expect(SedParser.getCommand("sed foo/bar")).toBe(SedCommands.sed);
        expect(SedParser.getCommand("rep/foo/bar")).toBe(SedCommands.rep);
        expect(SedParser.getCommand("rep foo/bar")).toBe(SedCommands.rep);
        expect(SedParser.getCommand("rep me")).toBeNull();

        expect(SedParser.hasPrefix("hello")).toBe(false);
        expect(SedParser.hasPrefix("sed")).toBe(false);
        expect(SedParser.hasPrefix("rep")).toBe(false);
        expect(SedParser.hasPrefix("rep me")).toBe(false);
        expect(SedParser.hasPrefix("sed is cool")).toBe(false);
        expect(SedParser.hasPrefix("sed /")).toBe(false);
        expect(SedParser.hasPrefix("rep /")).toBe(false);
        expect(SedParser.hasPrefix("sed /foo/bar/")).toBe(false);
        expect(SedParser.hasPrefix("rep /foo/bar/")).toBe(false);
        expect(SedParser.hasPrefix("sed -s /foo/bar/")).toBe(false);
        expect(SedParser.hasPrefix("sedfoo/bar/baz/")).toBe(false);
        expect(SedParser.hasPrefix("reply/foo/bar/")).toBe(false);
        expect(SedParser.hasPrefix(123)).toBe(false);

        expect(SedParser.isHelp("sed/")).toBe(true);
        expect(SedParser.isHelp("SED/")).toBe(true);
        expect(SedParser.isHelp("sed/   ")).toBe(true);
        expect(SedParser.isHelp("rep/")).toBe(true);
        expect(SedParser.isHelp("REP/   ")).toBe(true);
        expect(SedParser.isHelp("sed")).toBe(false);
        expect(SedParser.isHelp("rep")).toBe(false);
        expect(SedParser.isHelp("sed /")).toBe(false);
        expect(SedParser.isHelp("rep /")).toBe(false);
        expect(SedParser.isHelp("sed/foo/bar")).toBe(false);
        expect(SedParser.isHelp("rep foo/bar")).toBe(false);
    });

    test("parses single and chained rules with optional trailing slashes, flags, and custom mode flags", () => {
        const single = SedParser.parse("sed/foo/bar");
        expect(single.modes).toEqual([]);
        expect(single.rules).toHaveLength(1);
        expect(single.rules[0][0].flags).toBe("u");
        expect("FOO foo".replace(...single.rules[0])).toBe("FOO bar");

        const explicitInsensitive = SedParser.parse("sed/foo/bar/i");
        expect(explicitInsensitive.rules[0][0].flags).toBe("iu");
        expect("FOO foo".replace(...explicitInsensitive.rules[0])).toBe("bar foo");

        const emptyReplace = SedParser.parse("sed/foo//");
        expect("foo bar".replace(...emptyReplace.rules[0])).toBe(" bar");

        const customDefault = SedParser.parse("sed/foo/bar/", { defaultFlags: "g" });
        expect(customDefault.rules[0][0].flags).toBe("gu");

        const chained = SedParser.parse("sed/foo/bar/g   /BAZ/qux/m");
        expect(chained.modes).toEqual([]);
        expect(chained.rules).toHaveLength(2);
        expect(chained.rules[0][0].flags).toBe("gu");
        expect(chained.rules[1][0].flags).toBe("mu");

        const seqFirst = SedParser.parse("sed/foo/bar/S /bar/baz/");
        expect(seqFirst.modes).toEqual([SedModes.sequential]);
        expect(seqFirst.rules[0][0].flags).toBe("u");
        expect(seqFirst.rules).toHaveLength(2);

        const seqSecond = SedParser.parse("sed/foo/bar/ /bar/baz/S");
        expect(seqSecond.modes).toEqual([SedModes.sequential]);
        expect(seqSecond.rules).toHaveLength(2);

        const seqBoth = SedParser.parse("sed/foo/bar/gS /bar/baz/gS");
        expect(seqBoth.modes).toEqual([SedModes.sequential]);
        expect(seqBoth.rules[0][0].flags).toBe("gu");
        expect(seqBoth.rules[1][0].flags).toBe("gu");

        const dotAllAndSeq = SedParser.parse("sed/foo/bar/sS");
        expect(dotAllAndSeq.modes).toEqual([SedModes.sequential]);
        expect(dotAllAndSeq.rules[0][0].flags).toBe("su");

        const dotAllOnly = SedParser.parse("sed/foo/bar/s");
        expect(dotAllOnly.modes).toEqual([]);
        expect(dotAllOnly.rules[0][0].flags).toBe("su");

        const parWithFlags = SedParser.parse("sed/foo/bar/gP /bar/foo/g");
        expect(parWithFlags.modes).toEqual([SedModes.parallel]);
        expect(parWithFlags.rules[0][0].flags).toBe("gu");
        expect(parWithFlags.rules[1][0].flags).toBe("gu");

        const combined = SedParser.parse("sed/foo/bar/SP");
        expect(combined.modes).toEqual([SedModes.sequential, SedModes.parallel]);

        const acrossRules = SedParser.parse("sed/foo/bar/S /bar/baz/P");
        expect(acrossRules.modes).toEqual([SedModes.sequential, SedModes.parallel]);

        const customFlag = SedParser.parse("sed/foo/bar/SX", {
            flagModes: { ...sedFlagModes, X: "custom" }
        });
        expect(customFlag.modes).toEqual([SedModes.sequential, "custom"]);

        const spacedSingle = SedParser.parse("sed foo/bar");
        expect(spacedSingle.command).toBe(SedCommands.sed);
        expect(spacedSingle.rules).toHaveLength(1);
        expect("FOO foo".replace(...spacedSingle.rules[0])).toBe("FOO bar");

        const spacedChain = SedParser.parse("sed foo/bar/g baz/qux/m");
        expect(spacedChain.rules).toHaveLength(2);
        expect(spacedChain.rules[0][0].flags).toBe("gu");
        expect(spacedChain.rules[1][0].flags).toBe("mu");

        const literalFlag = SedParser.parse("sed/a.b (1)/$100/gL");
        expect(literalFlag.rules[0][0].flags).toBe("gu");
        expect("a.b (1) and aXb (1) and a.b (1)".replace(...literalFlag.rules[0])).toBe("$100 and aXb (1) and $100");

        const mixedLiteralAndRegex = SedParser.parse("sed/a.b/x/gL /foo\\d+/bar/g");
        expect(mixedLiteralAndRegex.rules).toHaveLength(2);
        expect("aXb a.b".replace(...mixedLiteralAndRegex.rules[0])).toBe("aXb x");
        expect("foo123".replace(...mixedLiteralAndRegex.rules[1])).toBe("bar");
    });

    test("parses rep literal commands with slash or space syntax, i defaults, and metacharacter escaping", () => {
        const repSlash = SedParser.parse("rep/a.b+c*?^${}()|[]/x$1$&$'");
        expect(repSlash.command).toBe(SedCommands.rep);
        expect(repSlash.rules).toHaveLength(1);
        expect(repSlash.rules[0][0].flags).toBe("iu");
        expect("A.b+c*?^${}()|[] and a.b+c*?^${}()|[]".replace(...repSlash.rules[0])).toBe(
            "x$1$&$' and a.b+c*?^${}()|[]"
        );

        const repSpace = SedParser.parse("rep hello world/hi there");
        expect(repSpace.command).toBe(SedCommands.rep);
        expect("Hello World! hello world!".replace(...repSpace.rules[0])).toBe("hi there! hello world!");

        const repExplicitFlags = SedParser.parse("rep/foo/bar/gi");
        expect(repExplicitFlags.rules[0][0].flags).toBe("giu");
        expect("FOO foo".replace(...repExplicitFlags.rules[0])).toBe("bar bar");

        const repChained = SedParser.parse("rep foo/bar/S bar/baz/");
        expect(repChained.modes).toEqual([SedModes.sequential]);
        expect(repChained.rules).toHaveLength(2);

        const repSlashEscape = SedParser.parse("rep `a/b`/c\\/d/");
        expect("a/b".replace(...repSlashEscape.rules[0])).toBe("c/d");

        const repBackslash = SedParser.parse("rep C:\\foo/D:\\bar");
        expect("path C:\\foo".replace(...repBackslash.rules[0])).toBe("path D:\\bar");
    });

    test("preserves escaped backslashes while unescaping escaped slashes and codeblocks", () => {
        expect(SedParser._parsePattern("a\\/b")).toBe("a/b");
        expect(SedParser._parsePattern("a\\\\/b")).toBe("a\\\\/b");
        expect(SedParser._parsePattern("a\\\\\\/b")).toBe("a\\\\/b");
        expect(SedParser._parsePattern("a\\nb\\dc")).toBe("a\\nb\\dc");

        const { rules } = SedParser.parse("sed/`a\\/b`/`c\\\\\\/d`/`g`");
        expect(rules[0][0].source).toBe("a\\/b");
        expect(rules[0][0].flags).toBe("gu");
        expect(rules[0][1]).toBe("c\\\\/d");

        const slashInCodeblock = SedParser.parse("sed/`a/b`/c/");
        expect(slashInCodeblock.rules[0][0].source).toBe("a\\/b");
        expect("a/b".replace(...slashInCodeblock.rules[0])).toBe("c");

        const spacedInline = SedParser.parse("sed/` foo `/bar/");
        expect(spacedInline.rules[0][0].source).toBe(" foo ");
        expect("x foo y".replace(...spacedInline.rules[0])).toBe("xbary");

        const literalBacktick = SedParser.parse("sed/`/x/");
        expect(literalBacktick.rules[0][0].source).toBe("`");
        expect("`a".replace(...literalBacktick.rules[0])).toBe("xa");

        const trailingBackslash = SedParser.parse("sed/foo/`a/b\\`/");
        expect(trailingBackslash.rules[0][1]).toBe("a/b\\");
    });

    test("rejects malformed inputs, trailing text, incomplete rules, and invalid flags or regexes", () => {
        for (const bad of [
            5,
            null,
            "hello",
            "sed",
            "sed/",
            "sed /a/b/",
            "sed -s /a/b/",
            "sed/foo",
            "sed/foo/",
            "sed//bar/",
            "sed/``/bar/",
            "sed/```   ```/bar/",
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

        for (const badRule of ["sed/foo/bar/ /invalid", "sed/foo/bar/ /", "sed/foo/bar/ /``/baz/"]) {
            expect(() => SedParser.parse(badRule)).toThrow(
                expect.objectContaining({
                    name: "ParserError",
                    ref: expect.objectContaining({ code: SedErrorTypes.invalidRule, i: 1 })
                })
            );
        }

        expect(() => SedParser.parse("sed/a/b/ /c/d/ /e/f/", { maxRules: 2 })).toThrow(
            expect.objectContaining({
                name: "ParserError",
                ref: expect.objectContaining({ code: SedErrorTypes.tooManyRules, maxRules: 2 })
            })
        );

        for (const badFlags of [
            "sed/foo/bar/zz",
            "sed/foo/bar/y",
            "sed/foo/bar/SS",
            "sed/foo/bar/PP",
            "sed/foo/bar/LL",
            "sed/foo/bar/p"
        ]) {
            expect(() => SedParser.parse(badFlags)).toThrow(
                expect.objectContaining({
                    name: "ParserError",
                    ref: expect.objectContaining({ code: SedErrorTypes.invalidFlags, i: undefined })
                })
            );
        }

        expect(() =>
            SedParser.parse("sed/foo/bar/XX", {
                flagModes: { ...sedFlagModes, X: "custom" }
            })
        ).toThrow(
            expect.objectContaining({
                name: "ParserError",
                ref: expect.objectContaining({ code: SedErrorTypes.invalidFlags, i: undefined })
            })
        );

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
