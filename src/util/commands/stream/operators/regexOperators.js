import RE2 from "re2";

import { parseFlags, tokenizeOperatorArgs } from "./parseOperatorArgs.js";

import Util from "../../../Util.js";
import RegexUtil from "../../../misc/RegexUtil.js";

import TagError from "../../../../errors/TagError.js";

const maxReplaceOutputLength = 512 * Util.dataBytes.kilobyte;
const slashRuleRegex = /^\/((?:\\.|[^/])*)\/((?:\\.|[^/])*)\/([a-z]*)$/i;

function compilePattern(pattern, flags, label) {
    if (!RegexUtil.validFlags(flags)) {
        throw new TagError(`Invalid ${label} flags "${flags}"`, flags);
    }

    try {
        return new RE2(pattern, flags);
    } catch (err) {
        if (err instanceof SyntaxError) {
            throw new TagError(`Invalid ${label} pattern "${pattern}"`, pattern);
        }

        throw err;
    }
}

function grep(input, args) {
    const { flags, positionals } = parseFlags(args, new Set(["-i", "-v", "-F"]), { preserveBackslashes: true });

    const pattern = Util.first(positionals);

    if (!Util.nonemptyString(pattern)) {
        throw new TagError("grep requires a pattern");
    }

    const ignoreCase = flags.has("-i"),
        invert = flags.has("-v"),
        literal = flags.has("-F");

    const lines = String(input ?? "").split(/\r?\n/);

    if (literal) {
        const needle = ignoreCase ? pattern.toLowerCase() : pattern;

        return lines
            .filter(line => {
                const hay = ignoreCase ? line.toLowerCase() : line;
                return hay.includes(needle) !== invert;
            })
            .join("\n");
    }

    const regex = compilePattern(pattern, ignoreCase ? "i" : "", "grep");

    return lines
        .filter(line => {
            regex.lastIndex = 0;
            return regex.test(line) !== invert;
        })
        .join("\n");
}

function parseReplaceArgs(args) {
    const trimmed = String(args ?? "").trim();

    if (Util.empty(trimmed)) {
        throw new TagError("replace requires a pattern and replacement");
    }

    const slashMatch = trimmed.match(slashRuleRegex);

    if (slashMatch !== null) {
        const pattern = slashMatch[1].replaceAll("\\/", "/"),
            replacement = slashMatch[2].replaceAll("\\/", "/"),
            flags = Util.empty(slashMatch[3]) ? "g" : slashMatch[3].toLowerCase();

        return { pattern, replacement, flags };
    }

    const tokens = tokenizeOperatorArgs(trimmed, { preserveBackslashes: true });

    if (Util.empty(tokens)) {
        throw new TagError("replace requires a pattern and replacement");
    }

    const pattern = tokens[0],
        replacement = tokens[1] ?? "",
        flags = (tokens[2] ?? "g").toLowerCase();

    return { pattern, replacement, flags };
}

function replace(input, args) {
    const { pattern, replacement, flags } = parseReplaceArgs(args),
        regex = compilePattern(pattern, flags, "replace");

    const source = String(input ?? ""),
        output = source.replace(regex, replacement);

    if (output.length > maxReplaceOutputLength) {
        throw new TagError(`replace output exceeds maximum of ${maxReplaceOutputLength} characters`);
    }

    return output;
}

const RegexOperators = Object.freeze([
    {
        name: "grep",
        execute: grep,
        argsAsInput: false,
        usage: "grep [-i] [-v] [-F] <pat>",
        description: "Filter lines (RE2; -F literal)."
    },
    {
        name: "replace",
        execute: replace,
        argsAsInput: false,
        usage: "replace <pat> <rep> [flags]",
        description: "RE2 replace (/pat/rep/flags)."
    }
]);

export default RegexOperators;
