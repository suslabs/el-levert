import { parseFlags } from "./parseOperatorArgs.js";

import Util from "../../../Util.js";

import TagError from "../../../../errors/TagError.js";

function splitLines(input) {
    const text = String(input ?? "");
    return Util.empty(text) ? [] : text.split(/\r?\n/);
}

function slice(input, args) {
    const { positionals } = parseFlags(args);

    if (Util.empty(positionals)) {
        throw new TagError("slice requires a start index");
    }

    const start = Util.parseInt(positionals[0]),
        end = typeof positionals[1] === "undefined" ? undefined : Util.parseInt(positionals[1]);

    if (Number.isNaN(start) || (typeof end !== "undefined" && Number.isNaN(end))) {
        throw new TagError("slice indices must be integers");
    }

    return splitLines(input).slice(start, end).join("\n");
}

function sort(input, args) {
    const { flags } = parseFlags(args, new Set(["-r", "-n", "-i"]));

    const reverseOrder = flags.has("-r"),
        numeric = flags.has("-n"),
        ignoreCase = flags.has("-i");

    const lines = splitLines(input);

    lines.sort((a, b) => {
        let cmp;

        if (numeric) {
            const na = Number(a.trim()),
                nb = Number(b.trim());

            if (Number.isFinite(na) && Number.isFinite(nb)) {
                cmp = na - nb;
            } else {
                cmp = a.localeCompare(b);
            }
        } else if (ignoreCase) {
            cmp = a.toLowerCase().localeCompare(b.toLowerCase());
        } else {
            cmp = a.localeCompare(b);
        }

        return reverseOrder ? -cmp : cmp;
    });

    return lines.join("\n");
}

function uniq(input, args) {
    const { flags } = parseFlags(args, new Set(["-c", "-i"]));

    const count = flags.has("-c"),
        ignoreCase = flags.has("-i");

    const lines = splitLines(input);

    if (Util.empty(lines)) {
        return "";
    }

    const out = [];

    let prevLine = lines[0],
        prevKey = ignoreCase ? prevLine.toLowerCase() : prevLine,
        run = 1;

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i],
            key = ignoreCase ? line.toLowerCase() : line;

        if (key === prevKey) {
            run++;
            continue;
        }

        out.push(count ? `${run} ${prevLine}` : prevLine);
        prevLine = line;
        prevKey = key;
        run = 1;
    }

    out.push(count ? `${run} ${prevLine}` : prevLine);
    return out.join("\n");
}

function reverse(input) {
    return splitLines(input).reverse().join("\n");
}

function wc(input, args) {
    const { flags } = parseFlags(args, new Set(["-l", "-w", "-c"]));

    const text = String(input ?? ""),
        trimmed = text.trim();

    const lineCount = Util.empty(text) ? 0 : text.split(/\r?\n/).length,
        wordCount = Util.empty(trimmed) ? 0 : trimmed.split(/\s+/).length,
        charCount = text.length;

    if (flags.has("-l")) {
        return String(lineCount);
    } else if (flags.has("-w")) {
        return String(wordCount);
    } else if (flags.has("-c")) {
        return String(charCount);
    }

    return `${lineCount} lines, ${wordCount} words, ${charCount} chars`;
}

const LineOperators = Object.freeze([
    {
        name: "slice",
        execute: slice,
        argsAsInput: false,
        usage: "slice <start> [end]",
        description: "Slice lines (negatives ok)."
    },
    {
        name: "sort",
        execute: sort,
        argsAsInput: false,
        usage: "sort [-r] [-n] [-i]",
        description: "Sort lines (-r/-n/-i)."
    },
    {
        name: "uniq",
        execute: uniq,
        argsAsInput: false,
        usage: "uniq [-c] [-i]",
        description: "Dedupe adjacent lines."
    },
    {
        name: "reverse",
        execute: reverse,
        argsAsInput: false,
        usage: "reverse",
        description: "Reverse line order."
    },
    {
        name: "wc",
        execute: wc,
        argsAsInput: false,
        usage: "wc [-l|-w|-c]",
        description: "Count lines, words, chars."
    }
]);

export default LineOperators;
