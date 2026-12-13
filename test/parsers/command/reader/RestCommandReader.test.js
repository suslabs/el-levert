import { describe, expect, test } from "vitest";

import PositionalCommandReader from "../../../../src/parsers/command/reader/PositionalCommandReader.js";
import RestCommandReader from "../../../../src/parsers/command/reader/RestCommandReader.js";

import CommandParseSession from "../../../../src/parsers/command/structs/CommandParseSession.js";

describe("RestCommandReader", () => {
    test("passes the entire remainder through without lexing it", () => {
        const session = new CommandParseSession({ argsText: '"one".split(" ")' });
        const rest = new RestCommandReader();

        expect(rest.read(session)).toEqual({ input: '"one".split(" ")', valid: true });
        expect(rest.read(session)).toEqual({ input: "", valid: true });
    });

    test("preserves a raw tail after a quoted positional prefix", () => {
        const session = new CommandParseSession({
            argsText: '"one two"   "unfinished   \\path\n next'
        });
        const position = new PositionalCommandReader();
        const rest = new RestCommandReader();

        expect(String(position.read(session).input)).toBe("one two");
        expect(rest.read(session)).toEqual({ input: '"unfinished   \\path\n next', valid: true });
    });

    test("starts after the furthest positional token even when the last read had a lower index", () => {
        const session = new CommandParseSession({ argsText: "one two three four" });
        const rest = new RestCommandReader();

        expect(new PositionalCommandReader({ index: 1 }).read(session).input).toBe("two three four");
        expect(new PositionalCommandReader().read(session).input).toBe("one");
        expect(rest.read(session).input).toBe("three four");
    });

    test("uses each source's own offset and honors custom separators", () => {
        const session = new CommandParseSession({ argsText: "original args", custom: "one -> two words" });
        const position = new PositionalCommandReader({ from: "custom", separator: "->" });

        expect(position.read(session).input).toBe("one ");
        expect(new RestCommandReader({ from: "custom" }).read(session).input).toBe("two words");
        expect(new RestCommandReader().read(session).input).toBe("original args");
    });
});
