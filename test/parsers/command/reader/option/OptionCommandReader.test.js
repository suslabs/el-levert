import { describe, expect, test } from "vitest";

import CommandOptionParser from "../../../../../src/parsers/command/CommandOptionParser.js";
import CommandTextLexer from "../../../../../src/parsers/command/CommandTextLexer.js";
import OptionCommandReader from "../../../../../src/parsers/command/reader/option/OptionCommandReader.js";

import CommandParseSession from "../../../../../src/parsers/command/structs/CommandParseSession.js";

import ParserError from "../../../../../src/errors/ParserError.js";

function readOption(reader, argsText) {
    const scan = new CommandOptionParser([reader]).scan(argsText);
    const session = new CommandParseSession({ argsText });
    session.openTextSource("args", scan.text, scan.occurrences);
    return { result: reader.read(session), text: scan.text };
}

describe("OptionCommandReader", () => {
    test("decodes the value inside the span it claims", () => {
        const reader = new OptionCommandReader({ name: "msg" });
        const lexer = new CommandTextLexer('--msg="it\'s a test" remaining');
        const head = lexer.peekBareWord("--msg".length, ["="]);
        lexer.idx = head.end;

        const occurrence = reader.readOccurrence(lexer, head, () => false);
        expect(occurrence).toMatchObject({ start: 0, valid: true });
        expect(String(occurrence.input)).toBe("it's a test");
        expect(lexer.str.slice(lexer.idx)).toBe(" remaining");
    });

    test("does not claim the next option when its separate value is absent", () => {
        const reader = new OptionCommandReader({ name: "title" });
        const lexer = new CommandTextLexer("--title = --debug");
        const head = lexer.peekBareWord("--title".length, ["="]);
        lexer.idx = head.end;

        const occurrence = reader.readOccurrence(lexer, head, () => true);
        expect(occurrence).toMatchObject({
            start: 0,
            input: undefined,
            valid: false,
            issues: [{ code: "missing_option_value" }]
        });
        expect(lexer.str.slice(lexer.idx)).toBe(" --debug");
    });

    test("recognizes exactly its declared named, long and short spellings", () => {
        const reader = new OptionCommandReader({
            name: "output",
            aliases: ["out"],
            shorthand: "o",
            syntax: "both"
        });
        expect(reader.spellings).toEqual(new Set(["--output", "--out", "-o", "output", "out"]));

        expect(readOption(reader, "out:file.txt tail")).toEqual({
            result: { input: "file.txt", valid: true },
            text: "tail"
        });
        expect(readOption(reader, "--out file.txt tail")).toEqual({
            result: { input: "file.txt", valid: true },
            text: "tail"
        });
        expect(readOption(reader, "-o file.txt tail").result.input).toBe("file.txt");
    });

    test("aggregates repeats with their original offsets and retains the last value", () => {
        const reader = new OptionCommandReader({ name: "level" });
        const { result } = readOption(reader, " --level high --level low");

        expect(result).toMatchObject({
            input: "low",
            valid: false,
            issues: [{ code: "duplicate_option", ref: { name: "level", index: 14 } }]
        });
    });

    test("distinguishes an omitted option, a bare flag, and a quoted boolean", () => {
        const reader = new OptionCommandReader({ name: "silent", type: "boolean" });

        expect(readOption(reader, "myarg").result).toEqual({ input: undefined, valid: true });
        expect(readOption(reader, "--silent myarg")).toEqual({
            result: { input: "true", valid: true },
            text: "myarg"
        });
        const { result, text } = readOption(reader, '--silent "off" myarg');
        expect(String(result.input)).toBe("off");
        expect(text).toBe("myarg");
    });

    test("returns undefined when read without a prior option scan on that source", () => {
        const reader = new OptionCommandReader({ name: "debug", type: "boolean" });
        const session = new CommandParseSession({ argsText: "--debug" });

        expect(reader.read(session)).toEqual({ input: undefined, valid: true });
    });

    test("advances past multi-character attached delimiters and rejects spaced non-standalone assignments", () => {
        const reader = new OptionCommandReader({ name: "opt" });
        const lexer = new CommandTextLexer("--opt:=value next");
        const head = lexer.peekBareWord(10, [":="]);
        lexer.idx = head.end;

        expect(reader.readOccurrence(lexer, head, () => false)).toEqual({
            start: 0,
            input: "value",
            valid: true
        });
        expect(lexer.str.slice(lexer.idx)).toBe(" next");

        const spacedLexer = new CommandTextLexer("--opt ==value");
        const spacedHead = spacedLexer.peekBareWord(10, ["="]);
        spacedLexer.idx = spacedHead.end;

        expect(reader.readOccurrence(spacedLexer, spacedHead, () => false)).toEqual({
            start: 0,
            input: "==value",
            valid: true
        });
    });

    test("throws ParserError for unsupported option syntax", () => {
        expect(() => new OptionCommandReader({ name: "opt", syntax: "invalid" })).toThrow(ParserError);
    });
});
