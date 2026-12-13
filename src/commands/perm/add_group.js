import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class PermAddGroupCommand {
    static info = {
        name: "add_group",
        aliases: ["create", "create_group"],
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group_name> <level>",
        description: "Creates a new permission group with an assigned access level.",
        usage: "- <group_name>: Name of the new permission group.\n- <level>: Numerical permission level to assign to the group.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "groupName",
                kind: "positional",
                index: 0
            },
            {
                name: "levelText",
                kind: "positional",
                index: 1
            },
            {
                name: "level",
                from: "levelText",
                type: "number"
            }
        ]
    };

    async handler(ctx) {
        let g_name = ctx.arg("groupName");
        const levelText = ctx.arg("levelText");

        if (Util.empty(g_name) || Util.empty(levelText)) {
            return this.formatUsageReply();
        }

        {
            let err;
            [g_name, err] = getClient().permManager.checkName(g_name, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        const levelArg = ctx.arg("level", { validate: true }),
            [level, err] = getClient().permManager.checkLevel(levelArg.valid ? levelArg.value : null, false);

        if (err !== null) {
            return fmt`${configEmoji("warn")} ${err}.`;
        }

        {
            const err = this.parentCmd.checkLevel(ctx, level, "create a group");

            if (err !== null) {
                return err;
            }
        }

        try {
            await getClient().permManager.addGroup(
                g_name,
                level,
                {
                    validateNew: false
                },
                {
                    actor: ctx.msg.author.id
                }
            );
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            switch (err.message) {
                case "Group already exists":
                    return fmt`${configEmoji("warn")} Group ${bold(g_name)} already exists.`;
                default:
                    return fmt`${configEmoji("warn")} ${err.message}.`;
            }
        }

        return fmt`${configEmoji("ok")} Added group ${bold(g_name)} with level ${bold(level)}.`;
    }
}

export default PermAddGroupCommand;
