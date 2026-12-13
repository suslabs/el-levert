import { describe, expect, test } from "vitest";

import ListCommandReader from "../../../../src/parsers/command/reader/ListCommandReader.js";

import CommandParseSession from "../../../../src/parsers/command/structs/CommandParseSession.js";

describe("ListCommandReader", () => {
    test("reads text into token list using default separators", () => {
        const reader = new ListCommandReader();

        const session = new CommandParseSession({
            argsText: "alpha beta gamma"
        });

        expect(reader.read(session)).toEqual({ input: ["alpha", "beta", "gamma"], valid: true });
    });

    test("reads text with quoted values preserved", () => {
        const reader = new ListCommandReader();

        const session = new CommandParseSession({
            argsText: 'one "two three" four'
        });

        const { input: list, valid } = reader.read(session);
        expect(valid).toBe(true);
        expect(list.length).toBe(3);
        expect(list[0]).toBe("one");
        expect(list[1].value).toBe("two three");
        expect(list[2]).toBe("four");
    });

    test("reads text using custom separators", () => {
        const reader = new ListCommandReader({
            separator: ","
        });

        const session = new CommandParseSession({
            argsText: "a,b,c"
        });

        expect(reader.read(session)).toEqual({ input: ["a", "b", "c"], valid: true });
    });

    test("does not advance the source offset or start reading at it", () => {
        const reader = new ListCommandReader();

        const session = new CommandParseSession({
            argsText: "1 2 3"
        });

        const source = session.getTextSource();
        source.offset = 2;
        expect(reader.read(session).input).toEqual(["1", "2", "3"]);
        expect(source.offset).toBe(2);
    });
});
