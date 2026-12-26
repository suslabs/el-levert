import { getClient } from "../../LevertClient.js";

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
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        const refs = await getClient().tagManager.fetchReferences(t_name);

        if (refs === null) {
            return fmt`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;
        }

        const { aliases, pipelineAliases } = refs;

        if (Util.empty(aliases) && Util.empty(pipelineAliases)) {
            return fmt`${configEmoji("info")} Tag ${bold(t_name)} has ${bold("no")} aliases.`;
        }

        const total = aliases.length + pipelineAliases.length,
            lines = [];

        if (!Util.empty(aliases)) {
            const s = Util.s(aliases, "es"),
                count = number(aliases.length),
                header = fmt`${configEmoji("info")} Tag ${bold(t_name)} has ${bold(count)} alias${s}:`;

            if (total > TagAliasesCommand.maxInlineLimit) {
                lines.push(header);
            } else {
                lines.push(fmt`${header} ${join(aliases.map(formatAlias), ", ")}`);
            }
        }

        if (!Util.empty(pipelineAliases)) {
            const s = Util.s(pipelineAliases, "es"),
                count = number(pipelineAliases.length),
                header = fmt`${configEmoji("info")} Tag ${bold(t_name)} is referenced by ${bold(count)} pipeline alias${s}:`;

            if (total > TagAliasesCommand.maxInlineLimit) {
                lines.push(header);
            } else {
                lines.push(fmt`${header} ${join(pipelineAliases.map(formatAlias), ", ")}`);
            }
        }

        const content = join(lines, "\n");

        if (total > TagAliasesCommand.maxInlineLimit) {
            const sections = [];

            if (!Util.empty(aliases)) {
                sections.push(
                    join(
                        aliases.map(alias => alias.format()),
                        "\n"
                    ).render(false)
                );
            }

            if (!Util.empty(pipelineAliases)) {
                const pipeDump = join(
                    pipelineAliases.map(alias => alias.format()),
                    "\n"
                ).render(false);

                sections.push(`Pipeline aliases:\n${pipeDump}`);
            }

            return {
                content,
                ...DiscordUtil.getFileAttach(sections.join("\n\n"), "aliases.txt")
            };
        }

        return content;
    }
}

export default TagAliasesCommand;
