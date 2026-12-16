import { describe, expect, test } from "vitest";

import CommandParser from "../../../src/parsers/command/CommandParser.js";
import CommandOptionParser from "../../../src/parsers/command/CommandOptionParser.js";
import CommandTextLexer from "../../../src/parsers/command/CommandTextLexer.js";
import CommandArgumentSchema from "../../../src/parsers/command/schema/CommandArgumentSchema.js";
import OptionCommandReader from "../../../src/parsers/command/reader/option/OptionCommandReader.js";
import PositionalCommandReader from "../../../src/parsers/command/reader/PositionalCommandReader.js";
import RestCommandReader from "../../../src/parsers/command/reader/RestCommandReader.js";
import ListCommandReader from "../../../src/parsers/command/reader/ListCommandReader.js";
import MatchCommandReader from "../../../src/parsers/command/reader/MatchCommandReader.js";
import {
    BaseCommandType,
    IntegerCommandType,
    NumberCommandType,
    BooleanCommandType,
    StringCommandType,
    EnumCommandType,
    ArrayCommandType,
    ObjectCommandType,
    ScriptCommandType
} from "../../../src/parsers/command/type/index.js";
import CommandArgument from "../../../src/parsers/command/structs/CommandArgument.js";
import CommandParseSession from "../../../src/parsers/command/structs/CommandParseSession.js";
import CommandQuotedValue from "../../../src/parsers/command/structs/CommandQuotedValue.js";

import Paginator from "../../../src/structures/components/Paginator.js";
import TextCommand from "../../../src/structures/command/TextCommand.js";
import TextCommandContext from "../../../src/structures/command/context/TextCommandContext.js";

import CommandError from "../../../src/errors/CommandError.js";
import ParserError from "../../../src/errors/ParserError.js";

describe("CommandParser adversarial edge cases", () => {
    describe("CommandTextLexer quotes, escapes, separators, and bounds", () => {
        test("tracks escaped quotes and escaped backslashes accurately", () => {
            const escapedQuote = new CommandTextLexer('\\"unclosed --debug');
            const escapedTokens = escapedQuote.lex();
            expect(escapedTokens.map(token => token.value)).toEqual(['"unclosed', "--debug"]);
            expect(escapedTokens[0].value).not.toBeInstanceOf(CommandQuotedValue);

            const escapedBackslashQuote = new CommandTextLexer('\\\\"quoted val" tail');
            const backslashTokens = escapedBackslashQuote.lex();
            expect(backslashTokens.map(token => String(token.value))).toEqual(['\\"quoted', 'val"', "tail"]);

            const literalSlashThenQuote = new CommandTextLexer('\\"');
            expect(literalSlashThenQuote.nextToken()?.value).toBe('"');

            const trailingBackslash = new CommandTextLexer("abc\\");
            expect(trailingBackslash.nextToken()?.value).toBe("abc\\");

            const escapedSeparator = new CommandTextLexer("hello\\ world next");
            expect(escapedSeparator.lex().map(token => token.value)).toEqual(["hello world", "next"]);
        });

        test("distinguishes whole-token quotes from internal, adjacent, or escaped-ending segments", () => {
            const fullyQuoted = new CommandTextLexer('"hello world"').nextToken();
            expect(fullyQuoted.type).toBe("quoted");
            expect(fullyQuoted.value).toBeInstanceOf(CommandQuotedValue);

            const emptyQuoted = new CommandTextLexer('""').nextToken();
            expect(emptyQuoted.type).toBe("quoted");
            expect(emptyQuoted.value).toBeInstanceOf(CommandQuotedValue);
            expect(String(emptyQuoted.value)).toBe("");

            const innerQuoteSuffix = new CommandTextLexer('prefix="a b" next').nextToken();
            expect(innerQuoteSuffix.type).toBe("text");
            expect(innerQuoteSuffix.value).toBe("prefix=a b");

            const multiSegmentQuotes = new CommandTextLexer('"a"b"').nextToken();
            expect(multiSegmentQuotes.value).toBe('ab"');
            expect(multiSegmentQuotes.raw).toBe('"a"b"');
            expect(multiSegmentQuotes.type).toBe("text");

            const joinedQuotedEquals = new CommandTextLexer('"a"="b"').nextToken();
            expect(joinedQuotedEquals.value).toBe("a=b");
            expect(joinedQuotedEquals.raw).toBe('"a"="b"');
            expect(joinedQuotedEquals.type).toBe("text");

            const closedThenEscapedQuote = new CommandTextLexer('"a"\\"').nextToken();
            expect(closedThenEscapedQuote.value).toBe('a"');
            expect(closedThenEscapedQuote.raw).toBe('"a"\\"');
            expect(closedThenEscapedQuote.type).toBe("text");
        });

        test("respects non-strict unclosed quotes without marking them quoted", () => {
            const lexer = new CommandTextLexer('ok "unclosed next');
            const first = lexer.nextToken(false);
            const second = lexer.nextToken(false);

            expect(first.type).toBe("text");
            expect(first.value).toBe("ok");
            expect(second.type).toBe("text");
            expect(second.value).toBe("unclosed next");

            const unclosedEscapedEnd = new CommandTextLexer('"unclosed\\"').nextToken(false);
            expect(unclosedEscapedEnd.type).toBe("text");
            expect(unclosedEscapedEnd.value).toBe('unclosed"');

            expect(() => new CommandTextLexer('ok "unclosed').lex()).toThrow(ParserError);
        });

        test("handles empty separators, multi-char separators, and maxLen resets", () => {
            expect(new CommandTextLexer("a b", [""]).nextToken()?.value).toBe("a b");
            expect(new CommandTextLexer("a b", []).nextToken()?.value).toBe("a b");

            const strictArrow = new CommandTextLexer('one->two=>"three->four"', ["->", "=>"]);
            expect(strictArrow.lex().map(token => String(token.value))).toEqual(["one", "two", "three->four"]);

            const overlappingSeparators = new CommandTextLexer("a--b---c", ["-", "--"]);
            expect(overlappingSeparators.lex().map(token => token.value)).toEqual(["a", "b", "c"]);

            const bounded = new CommandTextLexer('"hello" next');
            expect(bounded.peekToken(7)?.value).toBeInstanceOf(CommandQuotedValue);
            expect(bounded.idx).toBe(0);
            expect(bounded.peekToken(6)).toBeNull();
            expect(bounded.idx).toBe(0);
        });

        test("handles overlapping multi-char delimiters in peekBareWord and consumeStandalone", () => {
            const lexer = new CommandTextLexer("--opt==val");
            expect(lexer.peekBareWord(Infinity, ["==", "="])).toEqual({
                spelling: "--opt",
                start: 0,
                end: 5,
                attached: "=="
            });
            expect(lexer.idx).toBe(0);

            const shorterFirst = new CommandTextLexer("--opt==val");
            expect(shorterFirst.peekBareWord(Infinity, ["=", "=="])).toEqual({
                spelling: "--opt",
                start: 0,
                end: 5,
                attached: "=="
            });

            const standalone = new CommandTextLexer("== 123", [" "]);
            expect(standalone.consumeStandalone("==")).toBe(true);
            expect(standalone.nextToken()?.value).toBe("123");

            const omittedDelimiters = new CommandTextLexer("--opt rest");
            expect(omittedDelimiters.peekBareWord()).toEqual({
                spelling: "--opt",
                start: 0,
                end: 5,
                attached: null
            });

            const attachedEquals = new CommandTextLexer("=123");
            expect(attachedEquals.consumeStandalone("=")).toBe(false);
            expect(attachedEquals.idx).toBe(0);
        });
    });

    describe("CommandOptionParser and OptionCommandReader edge cases", () => {
        test("deduplicates same-reader spellings while rejecting empty, invalid, and cross-reader collisions", () => {
            const sameReaderDup = new CommandOptionParser([
                new OptionCommandReader({ name: "foo", aliases: ["foo", "f", "f"] })
            ]);
            expect(sameReaderDup.scan("--foo 1").text).toBe("");

            expect(
                () => new CommandOptionParser([new OptionCommandReader({ name: "foo", aliases: ["bar baz"] })])
            ).toThrow(CommandError);

            expect(
                () =>
                    new CommandOptionParser([
                        new OptionCommandReader({ name: "foo" }),
                        new OptionCommandReader({ name: "bar", aliases: ["foo"] })
                    ])
            ).toThrow(CommandError);

            expect(() => new CommandOptionParser([new OptionCommandReader({ name: "", aliases: [] })])).toThrow(
                CommandError
            );
        });

        test("distinguishes prefix spellings, attached delimiters, and named vs dashed options", () => {
            const parser = new CommandParser({
                arguments: [
                    { name: "a", kind: "option", shorthand: "a" },
                    { name: "ab", kind: "option" },
                    { name: "id", kind: "option", syntax: "named" },
                    { name: "rest", kind: "rest" }
                ]
            });

            const session = parser.parse({ argsText: "--ab=first -a:second id=third --a fourth id=" });
            expect(session.results.get("ab").value).toBe("first");
            expect(session.results.get("a").valid).toBe(false);
            expect(session.results.get("a").value).toBe("fourth");
            expect(session.results.get("a").issues.map(issue => issue.code)).toEqual(["duplicate_option"]);
            expect(session.results.get("id").valid).toBe(false);
            expect(session.results.get("id").value).toBe("");
            expect(session.results.get("id").issues.map(issue => issue.code)).toEqual(["duplicate_option"]);
            expect(session.results.get("rest").value).toBe("");
        });

        test("handles spaced assignments, flags inside quotes, unclosed quotes, and -- marker", () => {
            const parser = new CommandParser({
                arguments: [
                    { name: "user", kind: "option" },
                    { name: "debug", kind: "option", type: "boolean" },
                    { name: "rest", kind: "rest" }
                ]
            });

            const spacedToFlag = parser.parse({ argsText: "--user = --debug tail" });
            expect(spacedToFlag.results.get("user")).toMatchObject({
                input: undefined,
                valid: false,
                issues: [expect.objectContaining({ code: "missing_option_value" })]
            });
            expect(spacedToFlag.results.get("debug").value).toBe(true);
            expect(spacedToFlag.results.get("rest").value).toBe("tail");

            const attachedFlag = parser.parse({ argsText: '--user=--debug --user:--debug --user "--debug"' });
            expect(attachedFlag.results.get("user").valid).toBe(false);
            expect(attachedFlag.results.get("user").value).toBe("--debug");
            expect(attachedFlag.results.get("debug").value).toBeUndefined();

            const spacedNotEquals = parser.parse({ argsText: "--user =--debug" });
            expect(spacedNotEquals.results.get("user")).toMatchObject({
                value: "=--debug",
                valid: true
            });

            const unclosedQuote = parser.parse({ argsText: 'ok "unfinished --debug' });
            expect(unclosedQuote.results.get("debug").value).toBeUndefined();
            expect(unclosedQuote.results.get("rest").value).toBe('ok "unfinished --debug');

            const escapedQuote = parser.parse({ argsText: '\\"prefix --debug' });
            expect(escapedQuote.results.get("debug").value).toBe(true);
            expect(escapedQuote.results.get("rest").value).toBe('\\"prefix');

            const afterEndMarker = parser.parse({ argsText: "--user -- --debug" });
            expect(afterEndMarker.results.get("user")).toMatchObject({
                input: undefined,
                valid: false,
                issues: [expect.objectContaining({ code: "missing_option_value" })]
            });
            expect(afterEndMarker.results.get("debug").value).toBeUndefined();
            expect(afterEndMarker.results.get("rest").value).toBe("--debug");

            const attachedUnclosed = parser.parse({ argsText: 'ok --user="unclosed' });
            expect(attachedUnclosed.valid).toBe(false);
            expect(attachedUnclosed.issues).toMatchObject([{ code: "unclosed_quote", ref: { index: 10 } }]);
        });

        test("handles boolean option edge cases and duplicate + missing value sequences cleanly", () => {
            const parser = new CommandParser({
                arguments: [
                    { name: "flag", kind: "option", shorthand: "f", type: "boolean" },
                    { name: "text", kind: "option" },
                    { name: "rest", kind: "rest" }
                ]
            });

            const spacedInvalid = parser.parse({ argsText: "--flag = maybe rest" });
            expect(spacedInvalid.results.get("flag").valid).toBe(false);
            expect(spacedInvalid.results.get("flag").issues[0].code).toBe("invalid_boolean");
            expect(spacedInvalid.results.get("rest").value).toBe("rest");

            const spacedEqualsEof = parser.parse({ argsText: "--flag =" });
            expect(spacedEqualsEof.results.get("flag").valid).toBe(false);
            expect(spacedEqualsEof.results.get("flag").issues[0].code).toBe("missing_option_value");

            const bareNonBool = parser.parse({ argsText: "--flag maybe rest" });
            expect(bareNonBool.results.get("flag").value).toBe(true);
            expect(bareNonBool.results.get("rest").value).toBe("maybe rest");

            const quotedBool = parser.parse({ argsText: '--flag "false" rest' });
            expect(quotedBool.results.get("flag").value).toBe(false);
            expect(quotedBool.results.get("rest").value).toBe("rest");

            const exprAfterFlag = parser.parse({ argsText: '--flag "false".length' });
            expect(exprAfterFlag.results.get("flag").value).toBe(true);
            expect(exprAfterFlag.results.get("rest").value).toBe('"false".length');

            const joinedExpr = parser.parse({ argsText: '--flag "false"=="false"' });
            expect(joinedExpr.results.get("flag").value).toBe(true);
            expect(joinedExpr.results.get("rest").value).toBe('"false"=="false"');

            const duplicateOverride = parser.parse({ argsText: "--flag=false -f" });
            expect(duplicateOverride.results.get("flag")).toMatchObject({
                input: "true",
                value: true,
                valid: false,
                issues: [expect.objectContaining({ code: "duplicate_option" })]
            });

            const dupThenInvalid = parser.parse({ argsText: "--flag --flag=maybe" });
            expect(dupThenInvalid.results.get("flag")).toMatchObject({
                input: "maybe",
                valid: false,
                issues: [
                    expect.objectContaining({ code: "duplicate_option" }),
                    expect.objectContaining({ code: "invalid_boolean" })
                ]
            });

            const valueThenMissing = parser.parse({ argsText: "--text ok --text" });
            expect(valueThenMissing.results.get("text")).toMatchObject({
                input: undefined,
                value: undefined,
                valid: false,
                issues: [
                    expect.objectContaining({ code: "missing_option_value" }),
                    expect.objectContaining({ code: "duplicate_option" })
                ]
            });

            const missingThenValue = parser.parse({ argsText: "--text --text ok" });
            expect(missingThenValue.results.get("text")).toMatchObject({
                input: "ok",
                value: "ok",
                valid: false,
                issues: [
                    expect.objectContaining({ code: "missing_option_value" }),
                    expect.objectContaining({ code: "duplicate_option" })
                ]
            });
        });

        test("supports leadingOptions mode with empty strings, whitespace, --, and non-option tokens", () => {
            const parser = new CommandParser({
                info: {
                    parser: { leadingOptions: true }
                },
                arguments: [
                    { name: "flag", kind: "option", type: "boolean" },
                    { name: "val", kind: "option" },
                    { name: "rest", kind: "rest" }
                ]
            });

            const withLeading = parser.parse({ argsText: '   --flag   --val "1 2"   body --flag' });
            expect(withLeading.results.get("flag").value).toBe(true);
            expect(withLeading.results.get("val").value).toBe("1 2");
            expect(withLeading.results.get("rest").value).toBe("body --flag");

            const stoppedByQuotedEmpty = parser.parse({ argsText: '"" --flag' });
            expect(stoppedByQuotedEmpty.results.get("flag").value).toBeUndefined();
            expect(stoppedByQuotedEmpty.results.get("rest").value).toBe('"" --flag');

            const stoppedByDashDash = parser.parse({ argsText: "-- --flag" });
            expect(stoppedByDashDash.results.get("flag").value).toBeUndefined();
            expect(stoppedByDashDash.results.get("rest").value).toBe("--flag");
        });
    });

    describe("CommandReaders and Type Classes edge cases", () => {
        test("handles out-of-bounds and out-of-order Positional + Rest reads and split overlaps", () => {
            const session = new CommandParseSession({ argsText: '""   one   "two words"' });
            const p0 = new PositionalCommandReader({ index: 0 });
            const p5 = new PositionalCommandReader({ index: 5 });
            const p1 = new PositionalCommandReader({ index: 1 });
            const rest = new RestCommandReader();

            const first = p0.read(session);
            expect(first.input).toBeInstanceOf(CommandQuotedValue);
            expect(String(first.input)).toBe("");

            expect(p5.read(session)).toEqual({ input: undefined, valid: true });
            expect(rest.read(session).input).toBe('one   "two words"');

            const session2 = new CommandParseSession({ argsText: "alpha   beta   gamma" });
            expect(p1.read(session2).input).toBe("beta   gamma");
            expect(p0.read(session2).input).toBe("alpha");
            expect(rest.read(session2).input).toBe("gamma");

            expect(PositionalCommandReader.split("a---b", { separator: "--", n: 2 })).toEqual(["a---b", ""]);
            expect(PositionalCommandReader.split("a--b", { separator: ["-", "--"], n: 2 })).toEqual(["a--b", ""]);
        });

        test("handles ListCommandReader edge cases without changing offset", () => {
            const csv = new ListCommandReader({ separator: "," });
            const session = new CommandParseSession({ argsText: 'a,,"b,c",,' });
            const { input, valid } = csv.read(session);

            expect(valid).toBe(true);
            expect(input.map(item => String(item))).toEqual(["a", "b,c"]);
            expect(session.getTextSource("args").offset).toBe(0);

            const quotedEmptySession = new CommandParseSession({ argsText: '"" ""' });
            expect(new ListCommandReader().read(quotedEmptySession).input.map(String)).toEqual(["", ""]);
        });

        test("does not suffer global or sticky RegExp lastIndex statefulness in MatchCommandReader", () => {
            const reader = new MatchCommandReader({ pattern: /item-(\d+)/g, index: 1 });
            const firstSession = new CommandParseSession({ argsText: "item-42 item-99" });
            const secondSession = new CommandParseSession({ argsText: "item-77" });

            expect(reader.read(firstSession)).toEqual({ input: "42", valid: true });
            expect(reader.read(secondSession)).toEqual({ input: "77", valid: true });

            const parser = new CommandParser({
                arguments: [
                    { name: "first", kind: "match", pattern: /id=(\d+)/g, index: 1, type: "int" },
                    {
                        name: "second",
                        kind: "match",
                        pattern: /id=(\d+)/g,
                        index: 1,
                        type: "int",
                        valid: { regex: /\d+/g }
                    }
                ]
            });
            expect(parser.parse({ argsText: "id=10 id=20" }).results.get("first").value).toBe(10);
            expect(parser.parse({ argsText: "id=30" }).results.get("first").value).toBe(30);
        });

        test("unwraps CommandQuotedValue cleanly across all types", () => {
            expect(new IntegerCommandType().coerce(new CommandQuotedValue("42", '"')).value).toBe(42);
            expect(new NumberCommandType().coerce(new CommandQuotedValue("3.5", '"')).value).toBe(3.5);
            expect(new BooleanCommandType().coerce(new CommandQuotedValue("false", '"')).value).toBe(false);
            expect(new StringCommandType().coerce(new CommandQuotedValue("text", '"')).value).toBe("text");
            expect(new EnumCommandType({ values: ["a", "b"] }).coerce(new CommandQuotedValue("a", '"')).value).toBe(
                "a"
            );
            expect(new ArrayCommandType().coerce(new CommandQuotedValue("[1,2]", '"')).value).toEqual([1, 2]);
            expect(new ObjectCommandType().coerce(new CommandQuotedValue('{"a":1}', '"')).value).toEqual({ a: 1 });
            expect(new BaseCommandType().coerce(new CommandQuotedValue('{"a":1}', '"')).value).toEqual({ a: 1 });
            expect(ScriptCommandType.parse(new CommandQuotedValue("`1 + 2`", '"'))).toEqual({
                body: "1 + 2",
                language: "",
                isScript: true
            });
        });

        test("handles tricky number, integer, enum, and CRLF script edge cases", () => {
            const num = new NumberCommandType();
            expect(num.coerce("   ").issue?.code).toBe("invalid_number");
            expect(num.coerce("NaN").issue?.code).toBe("invalid_number");
            expect(num.coerce("Infinity").issue?.code).toBe("invalid_number");
            expect(num.coerce("1,234.5").value).toBe(1234.5);

            const int = new IntegerCommandType();
            expect(int.coerce(" 42 ").value).toBe(42);
            expect(int.coerce("-0").value).toBe(-0);
            expect(int.coerce("42.0").issue?.code).toBe("invalid_integer");
            expect(int.coerce(Infinity).issue?.code).toBe("invalid_integer");

            const numEnum = new EnumCommandType({ values: [0, 1] });
            expect(numEnum.coerce("").issue?.code).toBe("invalid_enum");
            expect(numEnum.coerce("   ").issue?.code).toBe("invalid_enum");
            expect(numEnum.coerce(false).issue?.code).toBe("invalid_enum");
            expect(numEnum.coerce("0").value).toBe(0);
            expect(numEnum.coerce(1).value).toBe(1);

            const crlfScript = ScriptCommandType.parse("```js\r\n1 + 1\r\n```");
            expect(crlfScript).toEqual({
                body: "1 + 1",
                language: "js",
                isScript: true
            });

            const emptyFenced = ScriptCommandType.parse("```\n```");
            expect(emptyFenced).toEqual({
                body: "",
                language: "",
                isScript: true
            });
        });
    });

    describe("CommandArgument, Schema, CommandParser, Paginator, and TextCommandContext", () => {
        test("validates required empty scalars and constraints accurately", () => {
            const strArg = new CommandArgument(
                "text",
                "args",
                null,
                new StringCommandType(),
                { required: true },
                null,
                "string"
            );
            expect(strArg.parse(new CommandParseSession({ argsText: "" })).valid).toBe(false);

            const quotedEmptyArg = new CommandArgument(
                "qtext",
                "args",
                new PositionalCommandReader(),
                new StringCommandType(),
                { required: true },
                null,
                "string"
            );
            expect(quotedEmptyArg.parse(new CommandParseSession({ argsText: '""' })).valid).toBe(false);

            const scriptArg = new CommandArgument(
                "code",
                "raw",
                null,
                new ScriptCommandType(),
                { required: true },
                null,
                "script"
            );
            expect(scriptArg.parse(new CommandParseSession({ raw: "```\n```" })).valid).toBe(false);

            const boolArg = new CommandArgument(
                "flag",
                "raw",
                null,
                new BooleanCommandType(),
                { required: true },
                null,
                "boolean"
            );
            expect(boolArg.parse(new CommandParseSession({ raw: false })).valid).toBe(true);

            const numArg = new CommandArgument(
                "count",
                "raw",
                null,
                new IntegerCommandType(),
                { required: true },
                null,
                "int"
            );
            expect(numArg.parse(new CommandParseSession({ raw: 0 })).valid).toBe(true);
        });

        test("evaluates global regex constraint without sticky lastIndex bugs across runs", () => {
            const parser = new CommandParser({
                arguments: [{ name: "word", kind: "rest", type: "string", valid: { regex: /^[a-z]+$/g } }]
            });

            expect(parser.parse({ argsText: "hello" }).valid).toBe(true);
            expect(parser.parse({ argsText: "world" }).valid).toBe(true);
            expect(parser.parse({ argsText: "again" }).valid).toBe(true);
        });

        test("supports nested groups, derived option sources, and option-after-consumer ordering", () => {
            const parser = new CommandParser({
                arguments: [
                    { name: "rawMode", kind: "option", type: "string" },
                    { name: "target", from: "rawMode", kind: "positional", index: 0, type: "string" },
                    {
                        name: "nested",
                        from: "rawMode",
                        kind: "group",
                        properties: {
                            inner: {
                                kind: "group",
                                properties: {
                                    flag: { kind: "option", type: "boolean" },
                                    second: { kind: "positional", index: 1, type: "int" }
                                }
                            }
                        }
                    },
                    { name: "lateFlag", kind: "option", type: "boolean" },
                    { name: "body", kind: "rest" }
                ]
            });

            const ok = parser.parse({ argsText: '--rawMode "first 99 --nested_inner_flag" hello --lateFlag' });
            expect(ok.valid).toBe(true);
            expect(ok.results.get("target").value).toBe("first");
            expect(ok.results.get("nested").value).toEqual({ inner: { flag: true, second: 99 } });
            expect(ok.results.get("lateFlag").value).toBe(true);
            expect(ok.results.get("body").value).toBe("hello");
        });

        test("handles derived chains from invalid, empty, and non-string sources", () => {
            const parser = new CommandParser({
                arguments: [
                    { name: "num", kind: "positional", index: 0, type: "int" },
                    { name: "derivedDirect", from: "num", type: "any" },
                    { name: "derivedString", from: "num" },
                    { name: "derivedRead", from: "num", kind: "positional", index: 0, type: "int" }
                ]
            });

            const validZero = parser.parse({ argsText: "0" });
            expect(validZero.results.get("num").value).toBe(0);
            expect(validZero.results.get("derivedDirect").value).toBe(0);
            expect(validZero.results.get("derivedString").value).toBe("0");
            expect(validZero.results.get("derivedRead").value).toBe(0);

            const missing = parser.parse({ argsText: "" });
            expect(missing.results.get("num").value).toBeUndefined();
            expect(missing.results.get("derivedDirect").value).toBeUndefined();
            expect(missing.results.get("derivedString").value).toBeUndefined();
            expect(missing.results.get("derivedRead").value).toBeUndefined();

            const invalid = parser.parse({ argsText: "abc" });
            expect(invalid.results.get("num").valid).toBe(false);
            expect(invalid.results.get("derivedDirect").valid).toBe(false);
            expect(invalid.results.get("derivedDirect").issues).toMatchObject([{ code: "invalid_integer" }]);
            expect(invalid.results.get("derivedString").valid).toBe(false);
            expect(invalid.results.get("derivedString").issues).toMatchObject([{ code: "invalid_integer" }]);
            expect(invalid.results.get("derivedRead").valid).toBe(false);
            expect(invalid.results.get("derivedRead").issues).toMatchObject([{ code: "invalid_integer" }]);

            const silentInvalidParser = new CommandParser({
                arguments: [
                    { name: "src", kind: "rest", type: "int" },
                    { name: "derived", from: "src", type: "any" }
                ]
            });
            const silentSession = silentInvalidParser.parse({ argsText: "bad" });
            silentSession.results.get("src").issues.length = 0;
            const secondDerived = new CommandArgument(
                "late",
                "src",
                null,
                new StringCommandType(),
                null,
                null,
                "string"
            );
            expect(secondDerived.parse(silentSession)).toMatchObject({ valid: false, issues: [] });
        });

        test("rejects invalid schemas, duplicate argument names, group child conflicts, and bad source order", () => {
            expect(() => CommandArgumentSchema.compile([{ name: "a", kind: "option", index: 0 }])).toThrow(
                CommandError
            );
            expect(() =>
                CommandArgumentSchema.compile([{ name: "a", kind: "group", separator: ",", properties: {} }])
            ).toThrow(CommandError);
            expect(() => CommandArgumentSchema.compile([{ name: "a", type: { name: "enum", values: [] } }])).toThrow(
                CommandError
            );

            expect(
                () =>
                    new CommandParser({
                        arguments: [
                            { name: "dup", type: "string" },
                            { name: "dup", type: "int" }
                        ]
                    })
            ).toThrow(CommandError);

            expect(
                () =>
                    new CommandParser({
                        arguments: [{ name: "args", kind: "rest" }]
                    })
            ).toThrow(CommandError);

            expect(
                () =>
                    new CommandParser({
                        arguments: [
                            { name: "grp_child", type: "string" },
                            { name: "grp", kind: "group", properties: { child: { type: "string" } } }
                        ]
                    })
            ).toThrow(CommandError);

            expect(
                () =>
                    new CommandParser({
                        arguments: [
                            { name: "first", from: "later" },
                            { name: "later", kind: "rest" }
                        ]
                    })
            ).toThrow(CommandError);
        });

        test("handles TextCommandContext, Paginator declared options, and TextCommand subcommands", async () => {
            expect(CommandParser.parseInvocation("  !cmd\targ1  arg2  ")).toEqual({
                raw: "  !cmd\targ1  arg2  ",
                content: "  !cmd\targ1  arg2  ",
                name: "!cmd",
                argsText: "arg1  arg2"
            });
            expect(CommandParser.parseInvocation("   ")).toBeNull();

            class RootCmd extends TextCommand {
                async handler(ctx) {
                    return ctx.arg("flag", "body");
                }
            }

            const parent = new RootCmd({
                name: "root",
                arguments: [{ name: "rootArg", kind: "rest" }]
            });
            const child = new RootCmd({
                name: "sub",
                parent: "root",
                subcommand: true,
                arguments: [
                    ...Paginator.getArguments(),
                    { name: "flag", kind: "option", type: "boolean", shorthand: "f" },
                    { name: "body", kind: "rest", required: true }
                ]
            });
            parent.addSubcommand(child);

            const out = await parent.execute(new TextCommandContext({ argsText: "sub -f hello world" }));
            expect(out).toEqual([true, "hello world"]);

            const validatedCtx = new TextCommandContext({ command: child, argsText: "-f hello world" });
            const validated = validatedCtx.arg("flag", "body", { validate: true });
            expect(validated).toHaveLength(2);
            expect(validated[0]).toMatchObject({ name: "flag", value: true, valid: true });
            expect(validated[1]).toMatchObject({ name: "body", value: "hello world", valid: true });

            const badLimitCtx = new TextCommandContext({ command: child, argsText: '--limit "unclosed' });
            expect(() => Paginator.getOptions(badLimitCtx)).toThrow(/unclosed quote/i);
        });
    });
});
