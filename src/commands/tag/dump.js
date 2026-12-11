import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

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
                kind: "option",
                type: "boolean"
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

        const all = ctx.arg("all") || TagDumpCommand.info.aliases.includes(ctx.commandName),
            flags = all ? null : [false, "hidden"];

        let tags = await getClient().tagManager.dump(full, flags);

        if (Util.empty(tags)) {
            return fmt(true)`${configEmoji("info")} There are ${bold("no")} tags registered.`;
        }

        if (full) {
            let spaces = 0;

            if (!Util.empty(s_text)) {
                spaces = Util.parseInt(s_text);

                if (Number.isNaN(spaces) || spaces < 0) {
                    return `${getEmoji("warn")} Invalid indentation: ${s_text}`;
                }
            }

            const data = tags.map(tag => tag.getData()),
                json = JSON.stringify(data, undefined, spaces);

            return DiscordUtil.getFileAttach(json, "tags.json");
        }

        const format = tags.join(inline ? "," : "\n");
        return DiscordUtil.getFileAttach(format, "tags.txt");
    }
}

export default TagDumpCommand;
