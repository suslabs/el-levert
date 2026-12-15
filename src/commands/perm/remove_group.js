import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

class PermRemoveGroupCommand {
    static info = {
        name: "remove_group",
        aliases: ["delete", "delete_group"],
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group_name>",
        description: "Deletes a permission group and removes all of its member associations.",
        usage: "- <group_name>: Name of the permission group to delete.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "groupName",
                kind: "positional",
                index: 0
            }
        ]
    };

    async handler(ctx) {
        let g_name = ctx.arg("groupName");

        {
            let err;
            [g_name, err] = getClient().permManager.checkName(g_name, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        const group = await getClient().permManager.fetchGroup(g_name);

        if (group === null) {
            return fmt`${configEmoji("warn")} Group ${bold(g_name)} doesn't exist.`;
        }

        {
            const err = this.parentCmd.checkLevel(ctx, group.level, "remove a group", {
                pronoun: "yours"
            });

            if (err !== null) {
                return err;
            }
        }

        {
            const err = await this.parentCmd.checkSelfGroup(ctx, group, "remove a group you are a part of");

            if (err !== null) {
                return err;
            }
        }

        try {
            await getClient().permManager.removeGroup(group, false, {
                actor: ctx.author.id
            });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        return fmt`${configEmoji("ok")} Removed group ${bold(g_name)} and all of its users.`;
    }
}

export default PermRemoveGroupCommand;
