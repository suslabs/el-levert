import { TagTypes } from "../../structures/tag/TagTypes.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class TagSetTypeCommand {
    static info = {
        name: "set_type",
        args: "<name> <flag> [value]",
        summary: "Change a script tag's execution type or version flag.",
        description:
            "Changes a script tag's execution type, runtime environment, or script version flag (moderators only).",
        usage: "- <name>: The name of the tag to modify.\n- <flag>: The type property or script setting to change.\n- [value]: New setting value.",
        parser: {
            requireArgs: true
        },
        parent: "tag",
        subcommand: true,
        allowed: "mod",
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
            },
            {
                name: "flag",
                from: "tagArgs",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "value",
                from: "tagArgs",
                kind: "positional",
                index: 1,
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

        const flag = ctx.arg("flag"),
            value = ctx.arg("value");

        const meta = {};

        switch (flag) {
            case "version":
                meta.version = value;
                break;
            case "script":
                meta.type = TagTypes.defaults.scriptType;
                break;
            default:
                meta.type = flag;
        }

        if (flag !== "version" && Util.nonemptyString(value)) {
            meta.language = value;
        }

        try {
            await getClient().tagManager.updateProps(
                t_name,
                { meta },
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

            if (err.message === "Tag doesn't exist") {
                return fmt(true)`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;
            }

            return `${getEmoji("warn")} ${err.message}.`;
        }

        return fmt(true)`${configEmoji("ok")} Updated tag ${bold(t_name)}.`;
    }
}

export default TagSetTypeCommand;
