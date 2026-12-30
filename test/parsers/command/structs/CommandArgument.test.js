import { describe, expect, test, vi } from "vitest";

import CommandArgument from "../../../../src/parsers/command/structs/CommandArgument.js";
import CommandArgumentResult from "../../../../src/parsers/command/structs/CommandArgumentResult.js";
import CommandArgumentStates from "../../../../src/parsers/command/structs/CommandArgumentStates.js";
import CommandParseSession from "../../../../src/parsers/command/structs/CommandParseSession.js";
import CommandQuotedValue from "../../../../src/parsers/command/structs/CommandQuotedValue.js";

import PositionalCommandReader from "../../../../src/parsers/command/reader/PositionalCommandReader.js";
import ListCommandReader from "../../../../src/parsers/command/reader/ListCommandReader.js";

import BaseCommandType from "../../../../src/parsers/command/type/BaseCommandType.js";
import StringCommandType from "../../../../src/parsers/command/type/StringCommandType.js";
import IntegerCommandType from "../../../../src/parsers/command/type/IntegerCommandType.js";
import ScriptCommandType from "../../../../src/parsers/command/type/ScriptCommandType.js";

import CommandError from "../../../../src/errors/CommandError.js";

describe("CommandArgument", () => {
    test("normalizes input to lowercase when lowercase option is true", () => {
        const arg = new CommandArgument(
            "tag",
            "args",
            new PositionalCommandReader({ index: 0 }),
            new StringCommandType(),
            null,
            true
        );

        const session = new CommandParseSession({
            argsText: "MYTAG"
        });

        const result = arg.parse(session);
        expect(result.value).toBe("mytag");
    });

    test("normalizes CommandQuotedValue to lowercase", () => {
        const arg = new CommandArgument("tag", "args", null, new StringCommandType(), null, true);

        const session = new CommandParseSession({});
        session.getSourceValue = () => new CommandQuotedValue("QUOTED TEXT", '"');

        const result = arg.parse(session);
        expect(result.value).toBe("quoted text");
    });

    test("validates required arguments", () => {
        const arg = new CommandArgument(
            "count",
            "args",
            new PositionalCommandReader({ index: 0 }),
            new IntegerCommandType(),
            { required: true },
            false
        );

        const session = new CommandParseSession({
            argsText: ""
        });

        const result = arg.parse(session);
        expect(result.valid).toBe(false);
        expect(result.issues[0].code).toBe("required");
    });

    test("validates allowEmpty on strings and scripts via polymorphic type hooks", () => {
        const strArg = new CommandArgument(
            "text",
            "args",
            null,
            new StringCommandType(),
            { required: true, allowEmpty: false },
            false
        );

        const session = new CommandParseSession({});
        session.getSourceValue = () => "";

        const result = strArg.parse(session);
        expect(result.valid).toBe(false);
        expect(result.issues[0].code).toBe("empty");

        const scriptArg = new CommandArgument(
            "code",
            "raw",
            null,
            new ScriptCommandType(),
            { required: true, minLength: 3 },
            false
        );

        expect(scriptArg.parse(new CommandParseSession({ raw: "```\n```" })).valid).toBe(false);
        expect(scriptArg.parse(new CommandParseSession({ raw: "```js\nab\n```" })).valid).toBe(false);
        expect(scriptArg.parse(new CommandParseSession({ raw: "```js\nabc\n```" })).valid).toBe(true);

        const listArg = new CommandArgument(
            "nums",
            "args",
            new ListCommandReader({ kind: "list" }),
            new IntegerCommandType(),
            { required: true },
            false
        );

        const emptyListResult = listArg.parse(new CommandParseSession({ argsText: "" }));
        expect(emptyListResult.valid).toBe(false);
        expect(emptyListResult.issues[0].code).toBe("empty");
        expect(listArg.parse(new CommandParseSession({ argsText: "1" })).valid).toBe(true);
    });

    test("validates min and max on integer values", () => {
        const arg = new CommandArgument("count", "args", null, new IntegerCommandType(), { min: 5, max: 10 }, false);

        const session = new CommandParseSession({});

        session.getSourceValue = () => "3";
        expect(arg.parse(session).valid).toBe(false);

        session.getSourceValue = () => "15";
        expect(arg.parse(session).valid).toBe(false);

        session.getSourceValue = () => "7";
        expect(arg.parse(session).valid).toBe(true);
    });

    test("validates minLength and maxLength on string values", () => {
        const arg = new CommandArgument(
            "name",
            "args",
            null,
            new StringCommandType(),
            { minLength: 3, maxLength: 8 },
            false
        );

        const session = new CommandParseSession({});

        session.getSourceValue = () => "ab";
        expect(arg.parse(session).valid).toBe(false);

        session.getSourceValue = () => "waytoolongstring";
        expect(arg.parse(session).valid).toBe(false);

        session.getSourceValue = () => "perfect";
        expect(arg.parse(session).valid).toBe(true);
    });

    test("validates regex pattern constraints", () => {
        const arg = new CommandArgument(
            "code",
            "args",
            null,
            new StringCommandType(),
            { regex: /^[A-Z]{3}-\d{3}$/ },
            false
        );

        const session = new CommandParseSession({});

        session.getSourceValue = () => "invalid";
        expect(arg.parse(session).valid).toBe(false);

        session.getSourceValue = () => "ABC-123";
        expect(arg.parse(session).valid).toBe(true);
    });

    test("coerces list input elements individually", () => {
        const arg = new CommandArgument(
            "numbers",
            "args",
            new ListCommandReader({ kind: "list" }),
            new IntegerCommandType(),
            null,
            false
        );

        const session = new CommandParseSession({
            argsText: "10 20 30"
        });

        const result = arg.parse(session);
        expect(result.valid).toBe(true);
        expect(result.value).toEqual([10, 20, 30]);
    });

    test("reader instance kind defaults to constructor.kind", () => {
        const reader = new ListCommandReader();
        expect(reader.kind).toBe("list");
    });

    test("treats a declined read and coercion without issues as explicit failures", () => {
        const session = new CommandParseSession({ argsText: "input" });
        const type = new StringCommandType();
        const reader = new PositionalCommandReader();
        reader.read = () => ({ valid: false, input: undefined });
        const unreadable = new CommandArgument("unreadable", "args", reader, type, null, false);

        const rejectedType = new StringCommandType();
        rejectedType.coerce = () => ({ value: null, valid: false, issue: null });
        const rejected = new CommandArgument("rejected", "args", null, rejectedType, null, false);

        for (const arg of [unreadable, rejected]) {
            const result = arg.parse(session);
            expect(result.valid).toBe(false);
            expect(result.issues).toEqual([]);
        }
    });

    test("does not read or coerce an invalid derived source even without diagnostics", () => {
        const session = new CommandParseSession({});
        session.addResult(new CommandArgumentResult("source", "bad", "decoded", false));
        const type = new StringCommandType();
        const coerce = vi.spyOn(type, "coerce");
        const arg = new CommandArgument("copy", "source", null, type, null, false);

        expect(arg.parse(session)).toMatchObject({ input: undefined, value: undefined, valid: false, issues: [] });
        expect(coerce).not.toHaveBeenCalled();
    });

    test("keeps plain value/quote objects intact cleanly", () => {
        const plainObj = { value: "UPPER", quote: "'" };
        const session = new CommandParseSession({ custom: plainObj });
        const passthrough = new CommandArgument("obj", "custom", null, new BaseCommandType(), null, true);

        expect(passthrough.parse(session)).toMatchObject({
            input: plainObj,
            value: plainObj,
            valid: true
        });
    });

    test("parseSync returns resolved results for sync args and defers coercible isAsync args as pendingCoerce", async () => {
        const calls = [];

        class AsyncPrefixType extends BaseCommandType {
            static isAsync = true;

            async coerce(input, session, rawInput) {
                calls.push({ input, prefix: session.context.prefix, rawInput });
                return this._createSuccess(`${session.context.prefix}:${input}`);
            }
        }

        const arg = new CommandArgument(
            "target",
            "args",
            new PositionalCommandReader({ index: 0 }),
            new AsyncPrefixType(),
            { required: true },
            false
        );

        const missingSession = new CommandParseSession({ argsText: "", prefix: "p" });
        const missingResult = arg.parseSync(missingSession);
        expect(missingResult.resolved).toBe(true);
        expect(missingResult.valid).toBe(false);
        expect(missingResult.issues[0].code).toBe("required");
        expect(calls).toHaveLength(0);

        const presentSession = new CommandParseSession({ argsText: '"alice"', prefix: "p" });
        const pendingResult = arg.parseSync(presentSession);
        expect(pendingResult.state).toBe(CommandArgumentStates.pendingCoerce);
        expect(pendingResult.pending).toBe(true);
        expect(pendingResult.valid).toBe(true);
        expect(calls).toHaveLength(0);

        const resolved = await arg.resolvePending(presentSession, pendingResult);
        expect(resolved.resolved).toBe(true);
        expect(resolved.value).toBe("p:alice");
        expect(calls).toHaveLength(1);
        expect(calls[0].rawInput).toBeInstanceOf(CommandQuotedValue);
    });

    test("fails fast with CommandError when a non-isAsync type returns a Promise", () => {
        class BrokenSyncType extends BaseCommandType {
            coerce(input) {
                return Promise.resolve(this._createSuccess(input));
            }
        }

        const scalarArg = new CommandArgument(
            "scalar",
            "args",
            new PositionalCommandReader({ index: 0 }),
            new BrokenSyncType(),
            null,
            false
        );
        expect(() => scalarArg.parseSync(new CommandParseSession({ argsText: "hello" }))).toThrow(CommandError);
        expect(() => scalarArg.parse(new CommandParseSession({ argsText: "hello" }))).toThrow(CommandError);

        const listArg = new CommandArgument(
            "items",
            "args",
            new ListCommandReader({ kind: "list" }),
            new BrokenSyncType(),
            null,
            false
        );
        expect(() => listArg.parseSync(new CommandParseSession({ argsText: "a b" }))).toThrow(CommandError);
    });

    test("resolves mixed sync and async list elements sequentially and settles empty async lists synchronously", async () => {
        const order = [];

        class MixedAsyncIntType extends BaseCommandType {
            static isAsync = true;

            coerce(input) {
                if (input === "sync") {
                    order.push("sync");
                    return this._createSuccess(1);
                }

                if (input === "bad") {
                    return Promise.resolve().then(() => {
                        order.push("bad");
                        return this._createInvalid("invalid_item", "Invalid item", input, null);
                    });
                }

                return new Promise(resolve => {
                    setTimeout(() => {
                        order.push(input);
                        resolve(this._createSuccess(Number(input)));
                    }, 5);
                });
            }
        }

        const arg = new CommandArgument(
            "items",
            "args",
            new ListCommandReader({ kind: "list" }),
            new MixedAsyncIntType(),
            null,
            false
        );

        const emptyResult = arg.parseSync(new CommandParseSession({ argsText: "" }));
        expect(emptyResult.resolved).toBe(true);
        expect(emptyResult.value).toEqual([]);

        const session = new CommandParseSession({ argsText: "sync 2 bad 4" });
        const pending = arg.parseSync(session);
        expect(pending.state).toBe(CommandArgumentStates.pendingCoerce);
        expect(order).toEqual([]);

        const resolved = await arg.resolvePending(session, pending);
        expect(order).toEqual(["sync", "2", "bad", "4"]);
        expect(resolved.resolved).toBe(true);
        expect(resolved.valid).toBe(false);
        expect(resolved.value).toEqual([1, 2, null, 4]);
        expect(resolved.issues).toMatchObject([{ code: "invalid_item", message: "Invalid item" }]);
    });
});
