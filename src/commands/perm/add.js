import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import DiscordUtil from "../../util/DiscordUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

class PermAddCommand {
    static info = {
        name: "add",
        aliases: ["give"],
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group_name> <user>",
        description: "Assign a user to an existing permission group.",
        usage: "Give a group and a unique exact name, mention, ID, me or self. Quote names with spaces.",
        parser: {
            requireArgs: true
        },
        arguments: [{ name: "target", kind: "list", type: "string" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const args = ctx.arg("target");

        if (args.length < 2) {
            return this.formatUsageReply();
        }

        const [groupName, ...parts] = args,
            u_name = parts.join(" ");

        const manager = getClient().permManager,
            [g_name, nameError] = manager.checkName(groupName, false);

        if (nameError !== null) {
            return fmt`${configEmoji("warn")} ${nameError}.`;
        }

        const group = await manager.fetchGroup(g_name);

        if (group === null) {
            return fmt`${configEmoji("warn")} Group ${bold(g_name)} doesn't exist.`;
        }

        {
            const err = this.parentCmd.checkLevel(ctx, group.level, "add a user to a group");

            if (err !== null) {
                return err;
            }
        }

        const { target: targetUser, error } = await UserCommandUtil.resolve(ctx, u_name, { live: true });

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        {
            const err = this.parentCmd.checkSelfUser(ctx, targetUser.id, "add yourself to a group");

            if (err !== null) {
                return err;
            }
        }

        if (await manager.isInGroup(g_name, targetUser.id)) {
            return fmt`${configEmoji("warn")} User ${DiscordUtil.formatUser(targetUser)} is already a part of the group ${bold(g_name)}.`;
        }

        try {
            await manager.add(group, targetUser.id, false, {
                actor: ctx.author.id
            });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        return fmt`${configEmoji("ok")} Added user ${DiscordUtil.formatUser(targetUser)} to group ${bold(g_name)}.`;
    }
}

export default PermAddCommand;
