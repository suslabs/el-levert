import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

class TagUnhideCommand {
    static info = {
        name: "unhide",
        parent: "tag",
        subcommand: true,
        args: "<name>",
        description:
            "Restores a hidden tag so it appears normally in searches, listings, and auto-suggestions. Binary tags cannot be unhidden.",
        usage: "- <name>: The name of the tag to unhide.",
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

        {
            const err = await this.parentCmd.checkOwner(tag, ctx, this.name);

            if (err !== null) {
                return err;
            }
        }

        try {
            await getClient().tagManager.unhide(tag, false, {
                actor: ctx.msg.author.id
            });
        } catch (err) {
            if (err.name !== "TagError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        return fmt`${configEmoji("ok")} Unhid tag ${bold(t_name)}.`;
    }
}

export default TagUnhideCommand;
