import { parseFlags } from "./parseOperatorArgs.js";

import Table from "../../../../structures/text/table/Table.js";

import Util from "../../../Util.js";
import TypeTester from "../../../TypeTester.js";

import TagError from "../../../../errors/TagError.js";

const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);

const formatAliases = Object.freeze({
    txt: "text",
    md: "markdown"
});

const validFormats = new Set(["text", "ansi", "markdown", "html", "csv", "tsv", "json"]);

function parseJsonInput(input, label) {
    if (typeof input !== "string") {
        return input;
    }

    try {
        return JSON.parse(input);
    } catch {
        throw new TagError(`${label} requires valid JSON input`);
    }
}

function parsePath(path) {
    const trimmed = String(path ?? "").trim();

    if (Util.empty(trimmed) || trimmed === "$") {
        return [];
    }

    let stripped = trimmed;

    if (trimmed.startsWith("$.")) {
        stripped = trimmed.slice(2);
    } else if (trimmed.startsWith("$")) {
        stripped = trimmed.slice(1);
    }

    const segments = [],
        regex = /(?:\.?)([^.[\]]+)|\[(\d+|"[^"]*"|'[^']*')\]/g;

    let cursor = 0;

    for (const match of stripped.matchAll(regex)) {
        if (match.index !== cursor) {
            throw new TagError(`Invalid JSON path "${path}"`, path);
        }

        cursor += match[0].length;

        const key = match[1] ?? match[2];

        if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
            segments.push(key.slice(1, -1));
        } else {
            segments.push(key);
        }
    }

    if (cursor !== stripped.length) {
        throw new TagError(`Invalid JSON path "${path}"`, path);
    }

    return segments;
}

function json(input, args) {
    let value = parseJsonInput(input, "json");

    const { positionals } = parseFlags(args),
        path = Util.first(positionals);

    if (Util.nonemptyString(path)) {
        for (const segment of parsePath(path)) {
            if (forbiddenKeys.has(segment)) {
                throw new TagError(`Forbidden JSON path segment "${segment}"`, segment);
            }

            if (value == null || typeof value !== "object" || !Object.hasOwn(value, segment)) {
                return "";
            }

            value = value[segment];
        }
    }

    if (value == null) {
        return "";
    } else if (typeof value === "object") {
        return JSON.stringify(value, null, 2);
    }

    return String(value);
}

function keys(input) {
    const value = parseJsonInput(input, "keys");

    if (!TypeTester.isPlainObject(value)) {
        throw new TagError("keys requires a JSON object");
    }

    return Object.keys(value).join("\n");
}

function tableOperator(input, args) {
    const { flags, positionals } = parseFlags(args, new Set(["--no-header"]));

    const rawFormat = (Util.first(positionals) ?? "text").toLowerCase(),
        format = formatAliases[rawFormat] ?? rawFormat;

    if (!validFormats.has(format)) {
        throw new TagError(`Unknown table format "${rawFormat}"`, rawFormat);
    }

    const noHeader = flags.has("--no-header"),
        data = parseJsonInput(input, "table");

    if (!Array.isArray(data) || Util.empty(data)) {
        throw new TagError("table requires a non-empty JSON array");
    }

    const first = Util.first(data);

    let tbl;

    if (Array.isArray(first)) {
        if (!data.every(Array.isArray)) {
            throw new TagError("table rows must all be arrays");
        }

        tbl = noHeader ? new Table(data) : new Table(data.slice(1), { header: [first] });
    } else if (TypeTester.isPlainObject(first)) {
        const colNames = [];

        for (const record of data) {
            if (!TypeTester.isPlainObject(record)) {
                throw new TagError("table records must all be plain objects");
            }

            for (const key of Object.keys(record)) {
                if (!colNames.includes(key)) {
                    colNames.push(key);
                }
            }
        }

        const columns = colNames.map(id => (noHeader ? { id } : { id, title: id }));
        tbl = Table.fromRecords(data, columns, noHeader ? { header: [] } : undefined);
    } else {
        throw new TagError("table requires a JSON array of objects or arrays");
    }

    return tbl.render(format);
}

const DataOperators = Object.freeze([
    {
        name: "json",
        execute: json,
        argsAsInput: false,
        usage: "json [path]",
        description: "Read safe JSON path."
    },
    {
        name: "keys",
        execute: keys,
        argsAsInput: false,
        usage: "keys",
        description: "List JSON object keys."
    },
    {
        name: "table",
        execute: tableOperator,
        argsAsInput: false,
        usage: "table [fmt] [--no-header]",
        description: "Render JSON via Table."
    }
]);

export default DataOperators;
