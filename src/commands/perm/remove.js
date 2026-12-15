import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

class PermRemoveCommand {
    static info = {
        name: "remove",
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group_name> <user>",
        description: "Remove a user from an existing permission group.",
        usage: "- <group_name>: Name of the permission group.\n- <user>: Target user by mention, username, or Discord ID.",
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
                name: "userName",
                kind: "positional",
                index: 1
            }
        ]
    };

    async handler(ctx) {
        let g_name = ctx.arg("groupName"),
            u_name = ctx.arg("userName");

        if (Util.empty(g_name) || Util.empty(u_name)) {
            return this.formatUsageReply();
        }

        {
            let err;
            [g_name, err] = getClient().permManager.checkName(g_name, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        const group = await getClient().permManager.fetchGroup(g_name),
            targetUser = await this.parentCmd.findTargetUser(ctx, u_name);

        if (targetUser === null) {
            return fmt`${configEmoji("warn")} User ${code(u_name)} not found.`;
        }

        if (group === null) {
            return fmt`${configEmoji("warn")} Group ${bold(g_name)} doesn't exist.`;
        }

        {
            const action = fmt(false)`remove user ${DiscordUtil.formatUser(targetUser)} from a group`,
                err = this.parentCmd.checkLevel(ctx, group.level, action);

            if (err !== null) {
                return err;
            }
        }

        {
            const err = this.parentCmd.checkSelfUser(ctx, targetUser.id, "remove yourself from a group");

            if (err !== null) {
                return err;
            }
        }

        let removed = false;

        try {
            removed = await getClient().permManager.remove(group, targetUser.id, false, {
                actor: ctx.author.id
            });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        if (removed) {
            return fmt`${configEmoji("ok")} Removed user ${DiscordUtil.formatUser(targetUser)} from group ${bold(g_name)}.`;
        }

        return fmt`${configEmoji("warn")} User ${DiscordUtil.formatUser(targetUser)} is not in group ${bold(g_name)}.`;
    }
}

export default PermRemoveCommand;
