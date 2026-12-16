import { describe, expect, test } from "vitest";

import CommandOptionParser from "../../../src/parsers/command/CommandOptionParser.js";
import OptionCommandReader from "../../../src/parsers/command/reader/option/OptionCommandReader.js";
import FlagCommandReader from "../../../src/parsers/command/reader/option/FlagCommandReader.js";

import CommandError from "../../../src/errors/CommandError.js";
import ParserError from "../../../src/errors/ParserError.js";

const title = new OptionCommandReader({ name: "title" });
const debug = new OptionCommandReader({ name: "debug", type: "boolean" });

describe("CommandOptionParser", () => {
    test("routes each option even if a value-taking option precedes a flag", () => {
        for (const readers of [
            [title, debug],
            [debug, title]
        ]) {
            const result = new CommandOptionParser(readers).scan("--title --debug hello");
            expect(result.text).toBe("hello");
            expect(result.occurrences.get(title)).toMatchObject([{ valid: false }]);
            expect(result.occurrences.get(debug)).toMatchObject([{ input: "true", valid: true }]);
        }
    });

    test("preserves explicit empty values and permits an attached option-like value", () => {
        const parser = new CommandOptionParser([title, debug]);

        expect(parser.scan("--title= hello")).toMatchObject({
            text: "hello",
            occurrences: new Map([[title, [{ start: 0, input: "", valid: true }]]])
        });
        const { text, occurrences } = parser.scan("--title:--debug tail");
        expect(text).toBe("tail");
        expect(occurrences.get(title)).toMatchObject([{ input: "--debug" }]);
        expect(occurrences.has(debug)).toBe(false);
    });

    test("keeps quoted, escaped, and post-marker flag spellings in the text", () => {
        const parser = new CommandOptionParser([debug]);
        const result = parser.scan('"--debug" \\--debug --=keep -- --debug');

        expect(result.text).toBe('"--debug" \\--debug --=keep  --debug');
        expect(result.occurrences.size).toBe(0);
    });

    test("keeps an unclosed ordinary quoted span but rejects a malformed consumed value", () => {
        const parser = new CommandOptionParser([title, debug]);

        expect(parser.scan('rest "quote --debug').occurrences.size).toBe(0);
        expect(() => parser.scan('  --title="quote')).toThrow(ParserError);
    });

    test("stops a leading scan at the script, including after a bare boolean", () => {
        const parser = new CommandOptionParser([debug], true);

        for (const script of [
            '"hello world".split(" ") + / --debug /.source',
            '"false".length',
            '"true' + "unfinished".repeat(200),
            "--debug" + "more".repeat(200)
        ]) {
            expect(parser.scan(script).text).toBe(script);
            expect(parser.scan(`--debug ${script}`).text).toBe(script);
        }

        expect(parser.scan("-- --debug").text).toBe("--debug");
    });

    test("rejects ambiguous or unscannable spellings at compilation", () => {
        const conflict = new OptionCommandReader({ name: "other", aliases: ["debug"] });
        const bad = new OptionCommandReader({ name: "bad:name" });

        expect(() => new CommandOptionParser([debug, conflict])).toThrow(CommandError);
        expect(() => new CommandOptionParser([bad])).toThrow(CommandError);
    });

    test("stops value-taking options at FlagCommandReader boundaries without letting flags consume values", () => {
        const uses = new FlagCommandReader({ name: "uses" });
        const parser = new CommandOptionParser([title, uses]);

        const missing = parser.scan("--title --uses 1");
        expect(missing.text).toBe("1");
        expect(missing.occurrences.get(title)).toMatchObject([{ valid: false }]);
        expect(missing.occurrences.get(uses)).toMatchObject([{ input: "true", valid: true }]);
    });
});
