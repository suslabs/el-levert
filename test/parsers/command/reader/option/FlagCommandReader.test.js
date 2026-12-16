import { describe, expect, test } from "vitest";

import CommandOptionParser from "../../../../../src/parsers/command/CommandOptionParser.js";
import CommandTextLexer from "../../../../../src/parsers/command/CommandTextLexer.js";
import BaseOptionCommandReader from "../../../../../src/parsers/command/reader/option/BaseOptionCommandReader.js";
import FlagCommandReader from "../../../../../src/parsers/command/reader/option/FlagCommandReader.js";

import CommandParseSession from "../../../../../src/parsers/command/structs/CommandParseSession.js";

import ParserError from "../../../../../src/errors/ParserError.js";

function readFlag(reader, argsText) {
    const scan = new CommandOptionParser([reader]).scan(argsText);
    const session = new CommandParseSession({ argsText });
    session.openTextSource("args", scan.text, scan.occurrences);
    return { result: reader.read(session), text: scan.text };
}

describe("FlagCommandReader", () => {
    test("reads presence without consuming following BoolStrings or numeric tokens", () => {
        const reader = new FlagCommandReader({ name: "uses", aliases: ["use"], shorthand: "u" });

        expect(readFlag(reader, "steel")).toEqual({
            result: { input: undefined, valid: true },
            text: "steel"
        });
        expect(readFlag(reader, "steel --uses 1")).toEqual({
            result: { input: "true", valid: true },
            text: "steel  1"
        });
        expect(readFlag(reader, "--use false")).toEqual({
            result: { input: "true", valid: true },
            text: "false"
        });
        expect(readFlag(reader, "-u 0 tail")).toEqual({
            result: { input: "true", valid: true },
            text: "0 tail"
        });
    });

    test("rejects attached delimiter values and consumes the attached token cleanly", () => {
        const reader = new FlagCommandReader({ name: "uses" });

        expect(readFlag(reader, "steel --uses=false tail")).toEqual({
            result: {
                input: undefined,
                valid: false,
                issues: [
                    expect.objectContaining({
                        code: "unexpected_option_value",
                        ref: { name: "uses", index: 6, value: "false" }
                    })
                ]
            },
            text: "steel  tail"
        });

        expect(readFlag(reader, "--uses= 1")).toEqual({
            result: {
                input: undefined,
                valid: false,
                issues: [
                    expect.objectContaining({
                        code: "unexpected_option_value",
                        ref: { name: "uses", index: 0, value: "" }
                    })
                ]
            },
            text: "1"
        });

        const lexer = new CommandTextLexer('--uses="unclosed');
        const head = lexer.peekBareWord("--uses".length, ["="]);
        lexer.idx = head.end;
        expect(() => reader.readOccurrence(lexer, head)).toThrow(ParserError);
    });

    test("tracks duplicate flag occurrences and enforces BaseOptionCommandReader contract", () => {
        const reader = new FlagCommandReader({ name: "expert" });
        expect(readFlag(reader, "--expert --expert")).toMatchObject({
            result: {
                input: "true",
                valid: false,
                issues: [{ code: "duplicate_option", ref: { name: "expert", index: 9 } }]
            },
            text: ""
        });

        class MissingOccurrenceReader extends BaseOptionCommandReader {}
        expect(() => new MissingOccurrenceReader({ name: "bad" })).toThrow(ParserError);
    });
});
