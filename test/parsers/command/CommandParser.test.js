import { describe, expect, test, vi } from "vitest";

import CommandParser from "../../../src/parsers/command/CommandParser.js";
import BaseCommandType from "../../../src/parsers/command/type/BaseCommandType.js";

import CommandParseSession from "../../../src/parsers/command/structs/CommandParseSession.js";

import CommandArgumentStates from "../../../src/parsers/command/structs/CommandArgumentStates.js";
import CommandReaderKinds from "../../../src/parsers/command/reader/CommandReaderKinds.js";
import CommandTypeNames from "../../../src/parsers/command/type/CommandTypeNames.js";

import CommandError from "../../../src/errors/CommandError.js";

describe("CommandParser", () => {
    test("parseInvocation parses basic command text", () => {
        const parsed = CommandParser.parseInvocation("!tag add alpha body", "tag add alpha body");

        expect(parsed).toEqual({
            raw: "!tag add alpha body",
            content: "tag add alpha body",
            name: "tag",
            argsText: "add alpha body"
        });
        expect(CommandParser.parseInvocation("!", "")).toBeNull();
    });

    test("parses dashed options, quoted option values, and positional arguments", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "debug",
                    kind: CommandReaderKinds.option,
                    type: "boolean"
                },
                {
                    name: "user",
                    kind: CommandReaderKinds.option,
                    type: "integer",
                    aliases: ["u"]
                },
                {
                    name: "title",
                    kind: CommandReaderKinds.option,
                    type: "string"
                },
                {
                    name: "first",
                    kind: CommandReaderKinds.positional
                },
                {
                    name: "rest",
                    kind: CommandReaderKinds.rest
                }
            ]
        });

        const session = parser.parse({
            argsText: 'hello --debug --user = 123 --title "alpha beta" world remaining tokens'
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("debug").value).toBe(true);
        expect(session.results.get("user").value).toBe(123);
        expect(session.results.get("title").value).toBe("alpha beta");
        expect(session.results.get("first").value).toBe("hello");
        expect(session.results.get("rest").value).toBe("world remaining tokens");
    });

    test("parses named and both-syntax options", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "mode",
                    kind: CommandReaderKinds.option,
                    syntax: "named",
                    type: "string"
                },
                {
                    name: "limit",
                    kind: CommandReaderKinds.option,
                    syntax: "both",
                    type: "integer"
                }
            ]
        });

        const session = parser.parse({
            argsText: "mode = top --limit=7"
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("mode").value).toBe("top");
        expect(session.results.get("limit").value).toBe(7);
    });

    test("treats bare boolean options as true and leaves following text untouched", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "debug",
                    kind: CommandReaderKinds.option,
                    type: "boolean"
                },
                {
                    name: "first",
                    kind: CommandReaderKinds.positional
                }
            ]
        });

        const session = parser.parse({
            argsText: "--debug hello"
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("debug").value).toBe(true);
        expect(session.results.get("first").value).toBe("hello");
    });

    test("records duplicate options and keeps the last value", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "debug",
                    kind: CommandReaderKinds.option,
                    type: "boolean"
                }
            ]
        });

        const session = parser.parse({
            argsText: "--debug false --debug true"
        });

        expect(session.valid).toBe(false);
        expect(session.results.get("debug").value).toBe(true);
        expect(session.results.get("debug").issues).toMatchObject([{ code: "duplicate_option" }]);
        expect(session.syntaxValid).toBe(true);
    });

    test("keeps list reads independent from positional consumption", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "first",
                    kind: CommandReaderKinds.positional
                },
                {
                    name: "nums",
                    kind: CommandReaderKinds.list,
                    type: "integer"
                },
                {
                    name: "rest",
                    kind: CommandReaderKinds.rest
                }
            ]
        });

        const session = parser.parse({
            argsText: "1 2 3"
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("first").value).toBe("1");
        expect(session.results.get("nums").value).toEqual([1, 2, 3]);
        expect(session.results.get("rest").value).toBe("2 3");
    });

    test("parses direct script values through the script type", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "body",
                    kind: CommandReaderKinds.rest,
                    type: "script"
                }
            ]
        });

        const session = parser.parse({
            argsText: "```js\nconsole.log(1)\n```"
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("body").value).toEqual({
            body: "console.log(1)",
            language: "js",
            isScript: true
        });
    });

    test("reuses a shared match pattern across multiple arguments", () => {
        const pattern = /^(\S+)\s*(?:"([^"]*)")?\s*(.*)$/;

        let calls = 0;

        const exec = pattern.exec.bind(pattern);

        pattern.exec = text => {
            calls++;
            return exec(text);
        };

        const parser = new CommandParser({
            arguments: [
                {
                    name: "date",
                    reader: {
                        kind: CommandReaderKinds.match,
                        pattern,
                        index: 1
                    }
                },
                {
                    name: "quote",
                    reader: {
                        kind: CommandReaderKinds.match,
                        pattern,
                        index: 2
                    }
                },
                {
                    name: "message",
                    reader: {
                        kind: CommandReaderKinds.match,
                        pattern,
                        index: 3
                    }
                },
                {
                    name: "debug",
                    kind: "option",
                    type: "boolean"
                }
            ]
        });

        const session = parser.parse({
            argsText: 'tomorrow "hello there" remaining words --debug'
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("date").value).toBe("tomorrow");
        expect(session.results.get("quote").value).toBe("hello there");
        expect(session.results.get("message").value).toBe("remaining words");
        expect(calls).toBe(1);
    });

    test("supports top-level validation shorthand", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "num",
                    kind: CommandReaderKinds.positional,
                    type: "integer",
                    required: true,
                    valid: {
                        min: 5,
                        max: 10
                    }
                }
            ]
        });

        let session = parser.parse({
            argsText: "7"
        });

        expect(session.results.get("num").valid).toBe(true);
        expect(session.results.get("num").value).toBe(7);

        session = parser.parse({
            argsText: "12"
        });

        expect(session.results.get("num").valid).toBe(false);
        expect(session.results.get("num").issues[0].code).toBe("max");

        session = parser.parse({
            argsText: "abc"
        });

        expect(session.results.get("num").valid).toBe(false);
        expect(session.results.get("num").issues[0].code).toBe("invalid_integer");
    });

    test("handles unclosed quotes as validation issues instead of throwing", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "text",
                    kind: CommandReaderKinds.positional
                }
            ]
        });

        const session = parser.parse({
            argsText: '"world'
        });

        expect(session.valid).toBe(false);
        expect(session.issues.length).toBe(1);
        expect(session.issues[0].code).toBe("unclosed_quote");
        expect(session.issues[0].message).toBe("Unclosed quote");
        expect(session.issues[0].ref.index).toBe(0);
    });

    test("retains the original index of a malformed committed option value", () => {
        const parser = new CommandParser({ arguments: [{ name: "title", kind: "option" }] });
        const session = parser.parse({ argsText: '  --title="unfinished' });

        expect(session.syntaxValid).toBe(false);
        expect(session.issues).toMatchObject([{ code: "unclosed_quote", ref: { index: 10 } }]);
    });

    test("validates global and sticky regexes from zero without changing the configured index", () => {
        const regex = /word/gy;
        regex.lastIndex = 3;
        const parser = new CommandParser({ arguments: [{ name: "word", kind: "rest", valid: { regex } }] });

        expect(parser.parse({ argsText: "word" }).valid).toBe(true);
        expect(parser.parse({ argsText: "word" }).valid).toBe(true);
        expect(parser.parse({ argsText: "xword" }).valid).toBe(false);
        expect(regex.lastIndex).toBe(3);
    });

    test("rejects forward argument sources and preserves named context input and typed dependencies", () => {
        const number = { name: "number", from: "argsText", type: "integer" };
        const copy = { name: "copy", from: "number", type: "any" };

        expect(() => new CommandParser({ arguments: [copy, number] })).toThrow("before it is parsed");

        const parser = new CommandParser({ arguments: [number, copy] });
        expect(parser.parse({ argsText: "42" }).results.get("copy").value).toBe(42);
        expect(parser.parse({ argsText: "bad" }).results.get("copy")).toMatchObject({
            valid: false,
            value: undefined,
            issues: [{ code: "invalid_integer" }]
        });
    });

    test("passes the option-stripped source to a readerless argument declared before its option", () => {
        const parser = new CommandParser({
            arguments: [{ name: "text" }, { name: "debug", kind: "option", type: "boolean" }]
        });
        const session = parser.parse({ argsText: "hello --debug" });

        expect(session.results.get("text").value).toBe("hello");
        expect(session.results.get("debug").value).toBe(true);
    });

    test("passes the option-stripped text to readerless arguments on named sources", () => {
        const parser = new CommandParser({
            arguments: [
                { name: "flag", from: "custom", kind: "option", type: "boolean" },
                { name: "body", from: "custom" }
            ]
        });
        const session = parser.parse({ argsText: "ignored", custom: "alpha --flag omega" });

        expect(session.results.get("flag").value).toBe(true);
        expect(session.results.get("body").value).toBe("alpha  omega");
    });

    test("inherits a group's named source and carries a failed child result into the group", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "server",
                    kind: "group",
                    from: "settings",
                    properties: { port: { kind: "positional", type: "integer" } }
                }
            ]
        });

        expect(parser.parse({ argsText: "1000", settings: "8080" }).results.get("server")).toMatchObject({
            value: { port: 8080 },
            valid: true
        });
        expect(parser.parse({ argsText: "1000", settings: "invalid" }).results.get("server")).toMatchObject({
            value: { port: null },
            valid: false,
            issues: [{ code: "invalid_integer" }]
        });
    });

    test("computes requireArgs from config and child arguments", () => {
        const noRequired = new CommandParser({
            arguments: [{ name: "opt", kind: CommandReaderKinds.option, type: "string" }]
        });
        expect(noRequired.requireArgs).toBe(false);

        const configRequired = new CommandParser({
            info: { parser: { requireArgs: true } },
            arguments: [{ name: "opt", kind: CommandReaderKinds.option, type: "string" }]
        });
        expect(configRequired.requireArgs).toBe(true);

        const argRequired = new CommandParser({
            arguments: [{ name: "text", kind: CommandReaderKinds.positional, required: true }]
        });
        expect(argRequired.requireArgs).toBe(true);

        const validRuleRequired = new CommandParser({
            arguments: [{ name: "text", kind: CommandReaderKinds.positional, valid: { required: true } }]
        });
        expect(validRuleRequired.requireArgs).toBe(true);
    });

    test("parses tag add command arguments with embedded apostrophe (%t add test1234 a'b)", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "tagName",
                    kind: CommandReaderKinds.positional,
                    index: 0,
                    lowercase: true
                },
                {
                    name: "tagArgs",
                    kind: CommandReaderKinds.positional,
                    index: 1
                }
            ]
        });

        const session = parser.parse({
            argsText: "test1234 a'b"
        });

        expect(session.valid).toBe(true);
        expect(session.issues).toHaveLength(0);
        expect(session.results.has("tagName")).toBe(true);
        expect(session.results.get("tagName").value).toBe("test1234");
        expect(session.results.has("tagArgs")).toBe(true);
        expect(session.results.get("tagArgs").value).toBe("a'b");
    });

    test("parses tag add command arguments with contraction in tag body", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "tagName",
                    kind: CommandReaderKinds.positional,
                    index: 0,
                    lowercase: true
                },
                {
                    name: "tagArgs",
                    kind: CommandReaderKinds.positional,
                    index: 1
                }
            ]
        });

        const session = parser.parse({
            argsText: "test1234 don't forget to star"
        });

        expect(session.valid).toBe(true);
        expect(session.issues).toHaveLength(0);
        expect(session.results.get("tagName").value).toBe("test1234");
        expect(session.results.get("tagArgs").value).toBe("don't forget to star");
    });

    test("parses options alongside apostrophes in arguments", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "mode",
                    kind: CommandReaderKinds.option,
                    type: "string"
                },
                {
                    name: "tag",
                    kind: CommandReaderKinds.positional,
                    index: 0
                },
                {
                    name: "content",
                    kind: CommandReaderKinds.positional,
                    index: 1
                }
            ]
        });

        const session = parser.parse({
            argsText: '--mode="strict" mytag it\'s working'
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("mode").value).toBe("strict");
        expect(session.results.get("tag").value).toBe("mytag");
        expect(session.results.get("content").value).toBe("it's working");
    });

    test("throws CommandError on unsupported reader kind", () => {
        expect(() => {
            new CommandParser({
                arguments: [
                    {
                        name: "bad",
                        kind: "unsupported_kind"
                    }
                ]
            });
        }).toThrow(CommandError);
    });

    test("throws CommandError on unsupported argument type", () => {
        expect(() => {
            new CommandParser({
                arguments: [
                    {
                        name: "bad",
                        kind: CommandReaderKinds.positional,
                        type: "non_existent_type"
                    }
                ]
            });
        }).toThrow(CommandError);
    });

    test("expands schema shorthands such as type and validation constraints", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "lower",
                    kind: CommandReaderKinds.positional,
                    index: 0,
                    lowercase: true
                },
                {
                    name: "cnt",
                    kind: CommandReaderKinds.positional,
                    index: 1,
                    type: "int",
                    required: true
                }
            ]
        });

        const session = parser.parse({
            argsText: "UPPERCASE 42"
        });

        expect(session.valid).toBe(true);
        expect(session.results.get("lower").value).toBe("uppercase");
        expect(session.results.get("cnt").value).toBe(42);
    });

    test("parses flag readers without consuming following numeric tokens and rejects attached flag values", () => {
        const parser = new CommandParser({
            arguments: [
                {
                    name: "uses",
                    kind: CommandReaderKinds.flag,
                    aliases: ["use"]
                },
                {
                    name: "parts",
                    kind: CommandReaderKinds.list
                }
            ]
        });

        const validSession = parser.parse({ argsText: "steel ingot --uses 1" });
        expect(validSession.valid).toBe(true);
        expect(validSession.results.get("uses").value).toBe(true);
        expect(validSession.results.get("parts").value).toEqual(["steel", "ingot", "1"]);

        const invalidSession = parser.parse({ argsText: "steel --uses=false 1" });
        expect(invalidSession.valid).toBe(false);
        expect(invalidSession.results.get("uses")).toMatchObject({
            value: undefined,
            valid: false,
            issues: [{ code: "unexpected_option_value" }]
        });
        expect(invalidSession.results.get("parts").value).toEqual(["steel", "1"]);
    });

    test("parse() runs sync arguments eagerly and defers async arguments lazily until resolve()", async () => {
        class AsyncUpperType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                return this._createSuccess(String(input).toUpperCase());
            }
        }

        const parser = new CommandParser({
            arguments: [
                { name: "action", kind: CommandReaderKinds.positional, index: 0 },
                { name: "target", kind: CommandReaderKinds.positional, index: 1 },
                { name: "flag", kind: CommandReaderKinds.option, type: "boolean" }
            ]
        });

        const asyncType = new AsyncUpperType();
        const coerceSpy = vi.spyOn(asyncType, "coerce");
        parser.arguments[1].type = asyncType;

        const session = parser.parse({ argsText: "kick alice --flag" });

        expect(session).toBeInstanceOf(CommandParseSession);
        expect(session.valid).toBe(true);
        expect(session.hasPending).toBe(true);
        expect(session.results.get("action")).toMatchObject({ value: "kick", state: CommandArgumentStates.resolved });
        expect(session.results.get("flag")).toMatchObject({ value: true, state: CommandArgumentStates.resolved });
        expect(session.results.get("target")).toMatchObject({
            input: "alice",
            value: undefined,
            state: CommandArgumentStates.pendingCoerce
        });
        expect(coerceSpy).not.toHaveBeenCalled();

        const resolved = await parser.resolve(session);
        expect(resolved).toBe(session);
        expect(session.hasPending).toBe(false);
        expect(session.results.get("target")).toMatchObject({
            value: "ALICE",
            valid: true,
            state: CommandArgumentStates.resolved
        });
        expect(coerceSpy).toHaveBeenCalledTimes(1);

        expect(parser.resolve(session)).toBe(session);
    });

    test("resolves derived sequential readers, derived options, and nested groups in declaration order", async () => {
        class AsyncExpandType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                return this._createSuccess(`${input} 99 --nested_inner_flag`);
            }
        }

        const parser = new CommandParser({
            arguments: [
                { name: "raw", kind: CommandReaderKinds.positional, index: 0 },
                { name: "part", from: "raw", kind: CommandReaderKinds.positional, index: 0 },
                { name: "rest", from: "raw", kind: CommandReaderKinds.rest },
                {
                    name: "nested",
                    from: "raw",
                    kind: CommandReaderKinds.group,
                    properties: {
                        inner: {
                            kind: CommandReaderKinds.group,
                            properties: {
                                flag: { kind: CommandReaderKinds.option, type: "boolean" },
                                second: { kind: CommandReaderKinds.positional, index: 1, type: "int" }
                            }
                        }
                    }
                }
            ]
        });

        parser.arguments[0].type = new AsyncExpandType();

        const session = parser.parse({ argsText: "head" });
        expect(session.results.get("raw").state).toBe(CommandArgumentStates.pendingCoerce);
        expect(session.results.get("part").state).toBe(CommandArgumentStates.pendingRead);
        expect(session.results.get("rest").state).toBe(CommandArgumentStates.pendingRead);
        expect(session.results.get("nested").state).toBe(CommandArgumentStates.pendingRead);

        await parser.resolve(session);
        expect(session.valid).toBe(true);
        expect(session.results.get("part").value).toBe("head");
        expect(session.results.get("rest").value).toBe("99");
        expect(session.results.get("nested").value).toEqual({
            inner: {
                flag: true,
                second: 99
            }
        });
    });

    test("resolves nested groups containing an async child and propagates upstream async failure", async () => {
        class AsyncCheckType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                if (input === "bad") {
                    return this._createInvalid("bad_val", "Bad value", input);
                }

                return this._createSuccess(`ok:${input}`);
            }
        }

        const parser = new CommandParser({
            arguments: [
                {
                    name: "bundle",
                    kind: CommandReaderKinds.group,
                    properties: {
                        left: { kind: CommandReaderKinds.positional, index: 0 },
                        right: { kind: CommandReaderKinds.positional, index: 1, type: "int" }
                    }
                },
                { name: "copy", from: "bundle_left", type: "any" }
            ]
        });

        parser.arguments[0].type = new AsyncCheckType();

        const okSession = parser.parse({ argsText: "alpha 7" });
        expect(okSession.results.get("bundle_left").state).toBe(CommandArgumentStates.pendingCoerce);
        expect(okSession.results.get("bundle_right").state).toBe(CommandArgumentStates.resolved);
        expect(okSession.results.get("bundle").state).toBe(CommandArgumentStates.pendingRead);
        expect(okSession.results.get("copy").state).toBe(CommandArgumentStates.pendingRead);

        await parser.resolve(okSession);
        expect(okSession.valid).toBe(true);
        expect(okSession.results.get("bundle").value).toEqual({ left: "ok:alpha", right: 7 });
        expect(okSession.results.get("copy").value).toBe("ok:alpha");

        const badSession = parser.parse({ argsText: "bad 7" });
        await parser.resolve(badSession);
        expect(badSession.valid).toBe(false);
        expect(badSession.results.get("bundle")).toMatchObject({
            valid: false,
            issues: [{ code: "bad_val" }]
        });
        expect(badSession.results.get("copy")).toMatchObject({
            valid: false,
            value: undefined,
            issues: [{ code: "bad_val" }]
        });
    });

    test("reflects duplicate_option on async options immediately, deduplicates concurrent resolves, and retries after error", async () => {
        let shouldFail = true;
        let coerceCalls = 0;

        class FlakyAsyncType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                coerceCalls++;

                if (shouldFail) {
                    throw new CommandError("transient");
                }

                return this._createSuccess(`resolved:${input}`);
            }
        }

        const parser = new CommandParser({
            arguments: [{ name: "user", kind: CommandReaderKinds.option }]
        });

        parser.arguments[0].type = new FlakyAsyncType();

        const dupSession = parser.parse({ argsText: "--user a --user b" });
        expect(dupSession.valid).toBe(false);
        expect(dupSession.results.get("user").state).toBe(CommandArgumentStates.pendingCoerce);

        shouldFail = false;
        await parser.resolve(dupSession);
        expect(dupSession.valid).toBe(false);
        expect(dupSession.results.get("user")).toMatchObject({
            value: "resolved:b",
            valid: false,
            issues: [{ code: "duplicate_option" }]
        });

        shouldFail = true;
        coerceCalls = 0;

        const retrySession = parser.parse({ argsText: "--user alice" });
        const p1 = parser.resolve(retrySession);
        const p2 = parser.resolve(retrySession);
        expect(p2).toBe(p1);
        await expect(p1).rejects.toThrow("transient");
        expect(coerceCalls).toBe(1);
        expect(retrySession.hasPending).toBe(true);

        shouldFail = false;
        await parser.resolve(retrySession);
        expect(coerceCalls).toBe(2);
        expect(retrySession.hasPending).toBe(false);
        expect(retrySession.results.get("user").value).toBe("resolved:alice");
    });

    test("aborts pending results on ParserError in both Pass 1 and Pass 2", async () => {
        class AsyncRawType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                return this._createSuccess(input);
            }
        }

        const pass1Parser = new CommandParser({
            arguments: [
                { name: "first", kind: CommandReaderKinds.positional, index: 0 },
                { name: "second", kind: CommandReaderKinds.positional, index: 1 }
            ]
        });
        const asyncType = new AsyncRawType();
        const coerceSpy = vi.spyOn(asyncType, "coerce");
        pass1Parser.arguments[0].type = asyncType;

        const pass1Session = pass1Parser.parse({ argsText: 'alice "unclosed' });
        expect(pass1Session.syntaxValid).toBe(false);
        expect(pass1Session.hasPending).toBe(false);
        expect(pass1Parser.resolve(pass1Session)).toBe(pass1Session);
        expect(coerceSpy).not.toHaveBeenCalled();

        const pass2Parser = new CommandParser({
            arguments: [
                { name: "raw", kind: CommandReaderKinds.rest },
                { name: "part", from: "raw", kind: CommandReaderKinds.positional, index: 0 },
                { name: "tail", from: "raw", kind: CommandReaderKinds.rest }
            ]
        });
        pass2Parser.arguments[0].type = new AsyncRawType();

        const pass2Session = pass2Parser.parse({ argsText: '"unclosed' });
        expect(pass2Session.syntaxValid).toBe(true);
        expect(pass2Session.hasPending).toBe(true);

        await pass2Parser.resolve(pass2Session);
        expect(pass2Session.syntaxValid).toBe(false);
        expect(pass2Session.hasPending).toBe(false);
        expect(pass2Session.issues).toMatchObject([{ code: "unclosed_quote", ref: { index: 0 } }]);
        expect(pass2Session.results.has("part")).toBe(false);
        expect(pass2Session.results.has("tail")).toBe(false);
    });
});
