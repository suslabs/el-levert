import { describe, expect, test } from "vitest";

import TextCommandContext from "../../../../src/structures/command/context/TextCommandContext.js";
import TextCommand from "../../../../src/structures/command/TextCommand.js";

import CommandError from "../../../../src/errors/CommandError.js";

class DummyCommand extends TextCommand {
    async handler(ctx) {
        return "ok";
    }
}

describe("TextCommandContext", () => {
    const dummyCommand = new DummyCommand({
        name: "dummy",
        arguments: [
            {
                name: "tagName",
                kind: "positional",
                index: 0
            },
            {
                name: "tagArgs",
                kind: "positional",
                index: 1
            }
        ]
    });

    test("arg() returns parsed argument values", () => {
        const ctx = new TextCommandContext({
            command: dummyCommand,
            argsText: "myname mybody"
        });

        expect(ctx.arg("tagName")).toBe("myname");
        expect(ctx.arg("tagArgs")).toBe("mybody");
    });

    test("arg() parses arguments containing apostrophes without crashing", () => {
        const ctx = new TextCommandContext({
            command: dummyCommand,
            argsText: "test1234 a'b"
        });

        expect(ctx.arg("tagName")).toBe("test1234");
        expect(ctx.arg("tagArgs")).toBe("a'b");
    });

    test("arg() surfaces parse issues (such as unclosed quote) instead of unknown argument name", () => {
        const ctx = new TextCommandContext({
            command: dummyCommand,
            argsText: 'test1234 "unclosed body'
        });

        // When an unclosed quote occurs, ctx.arg("tagName") should throw a CommandError
        // describing the unclosed quote, NOT claim that tagName is an unknown argument!
        expect(() => ctx.arg("tagName")).toThrow(/unclosed quote/i);
    });

    test("arg() throws CommandError for truly unknown argument names", () => {
        const ctx = new TextCommandContext({
            command: dummyCommand,
            argsText: "hello world"
        });

        expect(() => ctx.arg("nonExistentArg")).toThrow(CommandError);
        expect(() => ctx.arg("nonExistentArg")).toThrow(/Unknown argument name/);
    });

    test("reports a syntax failure when the session has no diagnostic", () => {
        const ctx = new TextCommandContext({ command: dummyCommand, argsText: "first second" });
        ctx.parseArgs().failSyntax();

        expect(() => ctx.arg("tagName")).toThrow("Invalid command syntax");
    });

    test("uses the same validity check for named and zero-name access", () => {
        const command = new DummyCommand({
            name: "dummy",
            arguments: [{ name: "debug", kind: "option", type: "boolean" }]
        });
        const ctx = new TextCommandContext({ command, argsText: "--debug=maybe" });
        const result = ctx.arg("debug", { validate: true });

        expect(result.issues).toMatchObject([{ code: "invalid_boolean" }]);
        expect(() => ctx.arg("debug")).toThrow("debug: Invalid boolean");

        result.issues.length = 0;
        expect(() => ctx.arg("debug")).toThrow("Invalid argument: debug");
        expect(() => ctx.arg()).toThrow("Invalid argument: debug");
        expect(ctx.arg({ validate: true })).toEqual({ debug: result });
        expect(ctx.withArgs("--debug=false").arg()).toEqual({ debug: false });
    });

    test("reparses when an already parsed context changes commands or sourced properties", () => {
        const ctx = new TextCommandContext({ command: dummyCommand, argsText: "first second" });
        const body = new DummyCommand({ name: "body", arguments: [{ name: "body", kind: "rest" }] });
        const property = new DummyCommand({ name: "property", arguments: [{ name: "value", from: "raw" }] });

        expect(ctx.arg("tagName")).toBe("first");
        expect(body.createContext(ctx).arg("body")).toBe("first second");

        const sourced = new TextCommandContext({ command: property, raw: "before" });
        expect(sourced.arg("value")).toBe("before");
        expect(sourced.clone({ raw: "after" }).arg("value")).toBe("after");
    });
});
