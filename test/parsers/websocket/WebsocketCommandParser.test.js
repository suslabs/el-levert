import { describe, expect, test, vi } from "vitest";

import WebsocketCommandParser from "../../../src/parsers/websocket/WebsocketCommandParser.js";
import BaseWebsocketReader from "../../../src/parsers/websocket/reader/BaseWebsocketReader.js";
import BaseCommandReader from "../../../src/parsers/command/reader/BaseCommandReader.js";
import BaseCommandType from "../../../src/parsers/command/type/BaseCommandType.js";
import WebsocketCommand from "../../../src/structures/command/WebsocketCommand.js";

import CommandArgumentStates from "../../../src/parsers/command/structs/CommandArgumentStates.js";

import CommandError from "../../../src/errors/CommandError.js";
import ParserError from "../../../src/errors/ParserError.js";

describe("WebsocketCommandParser", () => {
    test("supports top-level validation shorthand through shared argument compilation", () => {
        const parser = new WebsocketCommandParser({
            count: {
                type: "integer",
                required: true,
                valid: {
                    min: 2
                }
            }
        });

        let session = parser.parse({}, {});

        expect(session.valid).toBe(false);
        expect(session.issues[0].code).toBe("required");

        session = parser.parse(
            {
                count: 3
            },
            {}
        );

        expect(session.valid).toBe(true);
        expect(session.results.get("count").value).toBe(3);
    });

    test("validates nested properties and array items without changing the caller's input", () => {
        const parser = new WebsocketCommandParser({
            group: {
                properties: {
                    count: { type: "integer", required: true, valid: { min: 1 } },
                    enabled: { type: "boolean", defaultValue: true },
                    ids: { type: "array", items: { type: "integer" } }
                }
            }
        });

        const input = { group: { count: "2", ids: ["3"], other: "raw" } };
        const result = parser.parse(input, {});

        expect(result.valid).toBe(true);
        expect(result.results.get("group").value).toEqual({ count: 2, enabled: true, ids: [3] });
        expect(input).toEqual({ group: { count: "2", ids: ["3"], other: "raw" } });

        const invalid = parser.parse({ group: {} }, {});
        expect(invalid.valid).toBe(false);
        expect(invalid.results.get("group").valid).toBe(false);
    });

    test("preserves explicitly allowed unknown group properties", () => {
        const parser = new WebsocketCommandParser({
            group: { additionalProperties: true, properties: { name: { type: "string" } } }
        });
        const result = parser.parse({ group: { name: "known", id: 5 } }, {});

        expect(result.results.get("group").value).toEqual({ name: "known", id: 5 });
    });

    test.each([BaseCommandReader, BaseWebsocketReader])("requires a concrete reader for %p", BaseReader => {
        expect(() => new BaseReader()).toThrow(ParserError);

        class Reader extends BaseReader {
            read(data) {
                return [this.options.prefix, data];
            }
        }

        class Child extends Reader {}

        const read = new Child({ prefix: "inherited" }).read;
        expect(read("value")).toEqual(["inherited", "value"]);
    });

    test("supports eager-sync and lazy-async resolution for scalars, arrays, and groups with deduplication", async () => {
        class AsyncTagType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                if (input === "bad") {
                    return this._createInvalid("bad_tag", "Bad tag", input);
                }

                return this._createSuccess(`resolved:${input}`);
            }
        }

        const parser = new WebsocketCommandParser({
            syncVal: { type: "integer", required: true },
            single: { type: "string" },
            list: { type: "array", items: { type: "string" } },
            group: {
                properties: {
                    name: { type: "string" },
                    asyncChild: { type: "string" }
                }
            }
        });

        const singleType = new AsyncTagType();
        const singleSpy = vi.spyOn(singleType, "coerce");
        parser.arguments[1].type = singleType;
        parser.arguments[2].items.type = new AsyncTagType();
        parser.arguments[3].properties[1].type = new AsyncTagType();

        const session = parser.parse(
            {
                syncVal: "5",
                single: "alpha",
                list: ["one", "two"],
                group: { name: "plain", asyncChild: "beta" }
            },
            {}
        );

        expect(session.valid).toBe(true);
        expect(session.hasPending).toBe(true);
        expect(session.results.get("syncVal")).toMatchObject({ value: 5, state: CommandArgumentStates.resolved });
        expect(session.results.get("single").state).toBe(CommandArgumentStates.pendingCoerce);
        expect(session.results.get("list").state).toBe(CommandArgumentStates.pendingCoerce);
        expect(session.results.get("group").state).toBe(CommandArgumentStates.pendingCoerce);
        expect(singleSpy).not.toHaveBeenCalled();

        const p1 = parser.resolve(session);
        const p2 = parser.resolve(session);
        expect(p2).toBe(p1);

        await p1;
        expect(session.hasPending).toBe(false);
        expect(session.valid).toBe(true);
        expect(singleSpy).toHaveBeenCalledTimes(1);
        expect(session.getValues()).toEqual({
            syncVal: 5,
            single: "resolved:alpha",
            list: ["resolved:one", "resolved:two"],
            group: { name: "plain", asyncChild: "resolved:beta" }
        });

        const badSession = parser.parse({ syncVal: 1, single: "bad" }, {});
        await parser.resolve(badSession);
        expect(badSession.valid).toBe(false);
        expect(badSession.issues).toMatchObject([{ code: "bad_tag", message: "Bad tag" }]);
    });

    test("WebsocketCommand and WebsocketCommandContext support eager sync args and lazy resolveArgs()", async () => {
        class AsyncLookupType extends BaseCommandType {
            static isAsync = true;

            async coerce(input) {
                if (input === "invalid") {
                    return this._createInvalid("not_found", "Target not found", input);
                }

                return this._createSuccess(`lookup:${input}`);
            }
        }

        const lookupType = new AsyncLookupType();
        const lookupSpy = vi.spyOn(lookupType, "coerce");

        class AsyncWsCommand extends WebsocketCommand {
            async handler(ctx) {
                if (ctx.args.skip) {
                    return { out: "skipped" };
                }

                const args = await ctx.resolveArgs();
                return { out: args.target };
            }
        }

        const cmd = new AsyncWsCommand({
            name: "ws_async",
            arguments: [
                { name: "skip", type: "boolean", defaultValue: false },
                { name: "target", type: "string" }
            ],
            response: [{ name: "out", type: "string", required: true }]
        });
        cmd.argumentsParser.arguments[1].type = lookupType;

        await expect(cmd.execute({ args: { skip: true, target: "alice" } })).resolves.toEqual({ out: "skipped" });
        expect(lookupSpy).not.toHaveBeenCalled();

        await expect(cmd.execute({ args: { skip: false, target: "alice" } })).resolves.toEqual({
            out: "lookup:alice"
        });
        expect(lookupSpy).toHaveBeenCalledTimes(1);

        await expect(cmd.execute({ args: { skip: false, target: "invalid" } })).rejects.toThrow(CommandError);
    });
});
