import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, join } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class TagRawCommand {
    static info = {
        name: "raw",
        aliases: ["code"],
        parent: "tag",
        subcommand: true,
        args: "<name>",
        description:
            "Displays the unrendered source body or attachment of a tag without executing it. If the tag is an alias, resolves and displays the full alias chain followed by the base tag's source.",
        usage: "- <name>: The name of the tag to view.",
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

        const tag = await getClient().tagManager.fetch(t_name);

        if (tag === null) {
            return fmt`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;
        }

        if (tag.isAlias) {
            let baseTag;

            try {
                baseTag = await getClient().tagManager.fetchAlias(tag, false);
            } catch (err) {
                if (err.name !== "TagError") {
                    throw err;
                }

                return fmt`${configEmoji("warn")} ${err.message}.`;
            }

            const [name, ...targets] = baseTag.formatHops();

            const chain = join(targets.map(bold), " -> ");

            let content = fmt`${configEmoji("info")} ${bold(name)} is an alias of ${chain}:`;

            if (!Util.empty(tag.args)) {
                content = fmt`${content} (with args: ${code(tag.args)})`;
            }

            const baseRaw = baseTag.getRaw(true);

            if (baseRaw.content) {
                content = fmt`${content}\n${baseRaw.content}`;
            }

            return { ...baseRaw, content };
        }

        const out = tag.getRaw(true);
        if (out.content) {
            out.content = fmt`${configEmoji("info")} ${out.content}`;
        }

        return out;
    }
}

export default TagRawCommand;
