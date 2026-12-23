import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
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

class TagDumpCommand {
    static info = {
        name: "dump",
        aliases: ["all", "list_all"],
        parent: "tag",
        subcommand: true,
        args: "[inline|full] [spaces] [--all]",
        description:
            "Exports registered tags from the database. When called with 'full', exports a complete JSON file containing tag metadata and content. Without arguments or with 'inline', outputs tag names.",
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

            const stream = formatDump(getClient().tagManager.fullDump(), spaces);
            return { files: [{ attachment: stream, name: "tags.json" }] };
        }

        const all = ctx.arg("all") || TagDumpCommand.info.aliases.includes(ctx.commandName),
            flags = all ? null : [false, "hidden"];

        const tags = await getClient().tagManager.dump(flags);

        if (Util.empty(tags)) {
            return fmt`${configEmoji("info")} There are ${bold("no")} tags registered.`;
        }

        const format = tags.join(inline ? "," : "\n");
        return DiscordUtil.getFileAttach(format, "tags.txt");
    }
}

export default TagDumpCommand;
