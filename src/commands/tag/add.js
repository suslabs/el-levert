import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

class TagAddCommand {
    static info = {
        name: "add",
        aliases: ["create"],
        parent: "tag",
        subcommand: true,
        args: "<name> [body]",
        description:
            "Creates a new tag under your ownership. Accepts plain text, markdown codeblocks for scripts, or Discord attachments (images, text files, or binary .bin files). The bot owner can also specify local file paths.",
        usage: "- <name>: Unique tag identifier to register.\n- [body]: Content of the tag, a Discord file URL, or a file attachment.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "tagName",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "tagArgs",
                kind: "positional",
                index: 1
            }
        ]
    };

    async handler(ctx) {
        let t_name = ctx.arg("tagName"),
            t_args = ctx.arg("tagArgs");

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

        let parsed = await this.parentCmd.parseBase(t_args, ctx, {
                allowFilePath: this.parentCmd.canUseFilePath(ctx)
            }),
            { body, meta } = parsed;

        if (parsed.err !== null) {
            return parsed.err;
        }

        {
            let err;
            [body, err] = getClient().tagManager.checkBody(body, false, meta.type === "binary");

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        let tag;

        try {
            tag = await getClient().tagManager.add(
                t_name,
                body,
                ctx.msg.author.id,
                meta,
                {
                    validateNew: false
                },
                {
                    actor: ctx.msg.author.id
                }
            );
        } catch (err) {
            if (err.name !== "TagError") {
                throw err;
            }

            switch (err.message) {
                case "Tag already exists": {
                    const existingTag = err.ref,
                        owner = await existingTag.getOwner(),
                        ownerText =
                            owner === "not found" ? " tag owner not found." : fmt` and is owned by ${code(owner)}.`;

                    return fmt`${configEmoji("warn")} Tag ${bold(t_name)} already exists,${ownerText}`;
                }
                default:
                    return fmt`${configEmoji("warn")} ${err.message}.`;
            }
        }

        return this.parentCmd.formatTagReply("Created", tag, t_name, parsed);
    }
}

export default TagAddCommand;
