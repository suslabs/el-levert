import { describe, expect, test, vi } from "vitest";

import TextCommandContext from "../../../../src/structures/command/context/TextCommandContext.js";
import TextCommand from "../../../../src/structures/command/TextCommand.js";
import BaseCommandType from "../../../../src/parsers/command/type/BaseCommandType.js";
import Paginator from "../../../../src/structures/components/Paginator.js";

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

    test("keeps parseArgs(), sync args, and Paginator synchronous while resolving async args lazily", async () => {
        class AsyncUserType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                return this._createSuccess(`resolved:${input}`);
            }
        }

        const cmd = new DummyCommand({
            name: "mixed",
            arguments: [
                ...Paginator.getArguments(),
                { name: "group", kind: "positional", index: 0 },
                { name: "user", kind: "positional", index: 1 }
            ]
        });

        const asyncType = new AsyncUserType();
        const coerceSpy = vi.spyOn(asyncType, "coerce");
        cmd.parser.arguments[4].type = asyncType;

        const ctx = new TextCommandContext({ command: cmd, argsText: "admins alice --page 2" });

        const session = ctx.parseArgs();
        expect(session).not.toBeInstanceOf(Promise);
        expect(session.hasPending).toBe(true);

        expect(ctx.arg("group")).toBe("admins");
        expect(Paginator.getOptions(ctx, { defaultLimit: 10 })).toMatchObject({ page: 2, limit: 10 });
        expect(coerceSpy).not.toHaveBeenCalled();

        expect(() => ctx.arg("user", "nonExistent")).toThrow(/Unknown argument name: nonExistent/);
        expect(coerceSpy).not.toHaveBeenCalled();

        const pending = ctx.arg("user");
        expect(pending).toBeInstanceOf(Promise);
        await expect(pending).resolves.toBe("resolved:alice");
        expect(coerceSpy).toHaveBeenCalledTimes(1);

        expect(ctx.arg("user")).toBe("resolved:alice");
        expect(ctx.arg("group", "user")).toEqual(["admins", "resolved:alice"]);
        expect(ctx.resolveArgs()).toBe(session);
    });

    test("resolves zero-name arg(), validate mode, concurrent requests, and retry after failure", async () => {
        let shouldFail = true;

        class RetryAsyncType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                if (shouldFail) {
                    throw new CommandError("temporary");
                }

                return this._createSuccess(`ok:${input}`);
            }
        }

        const cmd = new DummyCommand({
            name: "retry",
            arguments: [
                { name: "label", kind: "positional", index: 0 },
                { name: "target", kind: "positional", index: 1 }
            ]
        });
        cmd.parser.arguments[1].type = new RetryAsyncType();

        const ctx = new TextCommandContext({ command: cmd, argsText: "first beta" });

        const p1 = ctx.arg("target");
        const p2 = ctx.resolveArgs();
        await expect(p1).rejects.toThrow("temporary");
        await expect(p2).rejects.toThrow("temporary");

        shouldFail = false;
        const validated = await ctx.arg("target", { validate: true });
        expect(validated).toMatchObject({ value: "ok:beta", valid: true, resolved: true });

        expect(ctx.arg()).toEqual({ label: "first", target: "ok:beta" });

        const freshCtx = new TextCommandContext({ command: cmd, argsText: "one two" });
        await expect(freshCtx.arg()).resolves.toEqual({ label: "one", target: "ok:two" });
    });
});
