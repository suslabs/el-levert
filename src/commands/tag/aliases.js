import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, italic, join, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

function formatAlias(tag) {
    let format = bold(tag.name);

    if (!Util.empty(tag.args)) {
        const args = code(Util.trimString(tag.args, 100));
        format = fmt`${format} (args: ${args})`;
    }

    if (tag.isHidden) {
        format = fmt`${format} ${italic("(hidden)")}`;
    }

    return format;
}

class TagAliasesCommand {
    static maxInlineLimit = 20;

    static info = {
        name: "aliases",
        parent: "tag",
        subcommand: true,
        args: "<name>",
        description: "Lists all aliases pointing to a tag.",
        usage: "- <name>: The name of the tag to view aliases for.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "tagName",
                kind: "positional",
                index: 0,
                lowercase: true
            }
        ]
    };

    async handler(ctx) {
        let t_name = ctx.arg("tagName");

        {
            const err = this.parentCmd.checkCommand(t_name);

            if (err !== null) {
                return err;
            }
        }

        {
            let err;
            [t_name, err] = getClient().tagManager.checkName(t_name, false);

            if (err !== null) {
                return `${getEmoji("warn")} ${err}.`;
            }
        }

        const aliases = await getClient().tagManager.fetchAliases(t_name);

        if (aliases === null) {
            return fmt(true)`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;
        }

        if (Util.empty(aliases)) {
            return fmt(true)`${configEmoji("info")} Tag ${bold(t_name)} has ${bold("no")} aliases.`;
        }

        const s = Util.single(aliases) ? "" : "es",
            count = number(aliases.length);

        const header = fmt`${configEmoji("info")} Tag ${bold(t_name)} has ${bold(count)} alias${s}:`;

        if (aliases.length > TagAliasesCommand.maxInlineLimit) {
            const dump = join(
                aliases.map(alias => alias.format()),
                "\n"
            ).render(false);

            return {
                content: header.render(true),
                ...DiscordUtil.getFileAttach(dump, "aliases.txt")
            };
        }

        return fmt(true)`${header} ${join(aliases.map(formatAlias), ", ")}`;
    }
}

export default TagAliasesCommand;
