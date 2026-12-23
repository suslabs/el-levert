import { Readable } from "node:stream";

import yazl from "yazl";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";

const byteChunkSize = 4096;

function itemPrefix(indent, depth, i) {
    const separator = i === 0 ? "" : ",",
        padding = Util.empty(indent) ? "" : "\n" + indent.repeat(depth);

    return separator + padding;
}

function endContainer(indent, depth, count, delimiter) {
    const padding = count > 0 && !Util.empty(indent) ? "\n" + indent.repeat(depth) : "";
    return padding + delimiter;
}

function* formatBytes(bytes, indent, depth, indexed) {
    const colon = Util.empty(indent) ? ":" : ": ",
        padding = Util.empty(indent) ? "" : "\n" + indent.repeat(depth + 1);

    yield indexed ? "{" : "[";

    for (let start = 0; start < bytes.length; start += byteChunkSize) {
        const end = Math.min(start + byteChunkSize, bytes.length);

        let chunk = "";

        for (let i = start; i < end; i++) {
            const separator = i === 0 ? "" : ",",
                value = indexed ? `"${i}"${colon}${bytes[i]}` : String(bytes[i]);

            chunk += separator + padding + value;
        }

        yield chunk;
    }

    yield endContainer(indent, depth, bytes.length, indexed ? "}" : "]");
}

function* formatBuffer(buffer, indent, depth) {
    const colon = Util.empty(indent) ? ":" : ": ";

    yield "{" + itemPrefix(indent, depth + 1, 0) + '"type"' + colon + '"Buffer"';
    yield itemPrefix(indent, depth + 1, 1) + '"data"' + colon;
    yield* formatBytes(buffer, indent, depth + 1, false);
    yield endContainer(indent, depth, 2, "}");
}

function* formatTag(tag, indent) {
    const data = tag.getData();

    const colon = Util.empty(indent) ? ":" : ": ";

    let i = 0;
    yield "{";

    for (const [key, value] of Object.entries(data)) {
        if (typeof value === "undefined") {
            continue;
        }

        yield itemPrefix(indent, 2, i) + JSON.stringify(key) + colon;

        if (Buffer.isBuffer(value)) {
            yield* formatBuffer(value, indent, 2);
        } else if (value instanceof Uint8Array) {
            yield* formatBytes(value, indent, 2, true);
        } else {
            yield JSON.stringify(value);
        }

        i++;
    }

    yield endContainer(indent, 1, i, "}");
}

async function* formatDump(tags, spaces) {
    const indent = " ".repeat(Math.min(spaces, 10));

    let i = 0;
    yield "[";

    for await (const tag of tags) {
        yield itemPrefix(indent, 1, i);
        yield* formatTag(tag, indent);
        i++;
    }

    yield endContainer(indent, 0, i, "]");
}

async function* continueDump(chunks, source) {
    yield* chunks;
    chunks.length = 0;
    yield* source;
}

async function* zipDump(source, name, chunks = []) {
    const stream = Readable.from(continueDump(chunks, source), { objectMode: false });

    const archive = new yazl.ZipFile(),
        output = archive.outputStream;

    const onError = err => output.destroy(err);
    stream.on("error", onError);
    archive.on("error", onError);

    try {
        archive.addReadStream(stream, name);
        archive.end();
        yield* output;
    } finally {
        stream.destroy();
        output.destroy();
        await source.return();
    }
}

async function prepareDump(source, name, signal) {
    let chunks = [],
        size = 0;

    try {
        // eslint-disable-next-line no-constant-condition
        while (true) {
            signal?.throwIfAborted();

            const { value, done } = await source.next();

            if (done) {
                return { stream: Readable.from(chunks, { objectMode: false }), name };
            }

            const chunk = ArrayUtil.toBuffer(value);

            chunks.push(chunk);
            size += chunk.length;

            if (size > TagDumpCommand.zipThreshold) {
                const stream = zipDump(source, name, chunks);
                return { stream, name: "tags.zip" };
            }
        }
    } catch (err) {
        await source.return();
        throw err;
    }
}

class TagDumpCommand {
    static info = {
        name: "dump",
        aliases: ["all", "list_all"],
        parent: "tag",
        subcommand: true,
        args: "[inline|full] [spaces] [--all]",
        description:
            "Exports registered tags from the database. When called with 'full', exports a complete JSON file containing tag metadata and content. Without arguments or with 'inline', outputs tag names. Large exports are compressed as ZIP files.",
        usage: "- [inline|full]: Dump format mode ('full' for JSON export, 'inline' for name list).\n- [spaces]: Number of indentation spaces for full JSON dump.\n- [--all]: Include hidden tags in name dump.",
        arguments: [
            {
                name: "all",
                kind: "flag"
            },
            {
                name: "dumpType",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "spacingText",
                kind: "positional",
                index: 1,
                lowercase: true
            }
        ]
    };

    static zipThreshold = 10 * Util.dataBytes.megabyte;

    async handler(ctx) {
        const d_type = ctx.arg("dumpType"),
            s_text = ctx.arg("spacingText");

        const full = d_type === "full",
            inline = d_type === "inline";

        if (full) {
            if ((await getClient().tagManager.count()) === 0) {
                return fmt`${configEmoji("info")} There are ${bold("no")} tags registered.`;
            }

            let spaces = 0;

            if (!Util.empty(s_text)) {
                spaces = Util.parseInt(s_text);

                if (Number.isNaN(spaces) || spaces < 0) {
                    return fmt`${configEmoji("warn")} Invalid indentation: ${s_text}`;
                }
            }

            const name = "tags.json",
                attachment = signal => prepareDump(formatDump(getClient().tagManager.fullDump(), spaces), name, signal);

            return { files: [{ attachment, name }] };
        }

        const all = ctx.arg("all") || TagDumpCommand.info.aliases.includes(ctx.commandName),
            flags = all ? null : [false, "hidden"];

        const tags = await getClient().tagManager.dump(flags);

        if (Util.empty(tags)) {
            return fmt`${configEmoji("info")} There are ${bold("no")} tags registered.`;
        }

        const format = tags.join(inline ? "," : "\n");

        if (Util.getByteLength(format) > TagDumpCommand.zipThreshold) {
            const source = Readable.from([format])[Symbol.asyncIterator](),
                attachment = zipDump(source, "tags.txt");

            return { files: [{ attachment, name: "tags.zip" }] };
        }

        return DiscordUtil.getFileAttach(format, "tags.txt");
    }
}

export default TagDumpCommand;
