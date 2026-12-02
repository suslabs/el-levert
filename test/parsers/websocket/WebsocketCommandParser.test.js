import { describe, expect, test } from "vitest";

import WebsocketCommandParser from "../../../src/parsers/websocket/WebsocketCommandParser.js";
import BaseWebsocketReader from "../../../src/parsers/websocket/reader/BaseWebsocketReader.js";
import BaseCommandReader from "../../../src/parsers/command/reader/BaseCommandReader.js";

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
});
