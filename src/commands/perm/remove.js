import { getClient, getEmoji } from "../../LevertClient.js";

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
                return `${getEmoji("warn")} ${err}.`;
            }
        }

        const group = await getClient().permManager.fetchGroup(g_name);

        const find = Util.first(await getClient().findUsers(u_name, { sv_id: ctx.guildId }));

        if (typeof find === "undefined") {
            return fmt(true)`${configEmoji("warn")} User ${code(u_name)} not found.`;
        }

        if (group === null) {
            return fmt(true)`${configEmoji("warn")} Group ${bold(g_name)} doesn't exist.`;
        }

        {
            const action = fmt(false)`remove user ${DiscordUtil.formatUser(find.user)} from a group`,
                err = this.parentCmd.checkLevel(ctx, group.level, action);

            if (err !== null) {
                return err;
            }
        }

        let removed = false;

        try {
            removed = await getClient().permManager.remove(group, find.user.id, false, {
                actor: ctx.msg.author.id
            });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return `${getEmoji("warn")} ${err.message}.`;
        }

        if (removed) {
            return fmt(
                true
            )`${configEmoji("ok")} Removed user ${DiscordUtil.formatUser(find.user)} from group ${bold(g_name)}.`;
        }

        return fmt(
            true
        )`${configEmoji("warn")} User ${DiscordUtil.formatUser(find.user)} is not in group ${bold(g_name)}.`;
    }
}

export default PermRemoveCommand;
