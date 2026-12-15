import { getClient } from "../../LevertClient.js";

import { fmt, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

class PermRemoveAllCommand {
    static info = {
        name: "remove_all",
        aliases: ["take"],
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<user>",
        description: "Revoke all permission groups assigned to a user.",
        usage: "- <user>: Target user by mention, username, or Discord ID.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "userName",
                kind: "positional",
                index: 0
            }
        ]
    };

    async handler(ctx) {
        const u_name = ctx.arg("userName");

        if (Util.empty(u_name)) {
            return this.formatUsageReply();
        }

        const targetUser = await this.parentCmd.findTargetUser(ctx, u_name);

        if (targetUser === null) {
            const name = code(u_name);

            if (getClient().permManager.isOwner(ctx.author.id)) {
                const [fallbackId, idErr] = getClient().permManager.checkUserId(
                    this.parentCmd.parseFallbackUserId(u_name),
                    false
                );

                if (idErr !== null) {
                    return fmt`${configEmoji("warn")} ${idErr}.`;
                }

                let out = fmt`${configEmoji("warn")} User ${name} not found. Tried removing by verbatim input: ${name}`;

                const removed = await getClient().permManager.removeAll(fallbackId, {
                    actor: ctx.author.id
                });

                if (!removed) {
                    out = fmt`${out}\nUser doesn't have any permissions.`;
                }

                return out;
            }

            return fmt`${configEmoji("warn")} User ${name} not found.`;
        }

        const theirLevel = await getClient().permManager.maxLevel(targetUser.id);

        {
            const action = fmt(false)`remove permissions of a user (${DiscordUtil.formatUser(targetUser)})`,
                err = this.parentCmd.checkLevel(ctx, theirLevel, action);

            if (err !== null) {
                return err;
            }
        }

        {
            const err = this.parentCmd.checkSelfUser(ctx, targetUser.id, "remove your own permissions");

            if (err !== null) {
                return err;
            }
        }

        const removed = await getClient().permManager.removeAll(targetUser.id, {
            actor: ctx.author.id
        });

        if (!removed) {
            const targetIsOwner = getClient().permManager.isOwner(targetUser.id),
                suffix = targetIsOwner ? " other than being the bot owner." : ".";

            return fmt`${configEmoji("info")} User ${DiscordUtil.formatUser(targetUser)} doesn't have any permissions${suffix}`;
        }

        const owner = DiscordUtil.formatUser(targetUser, null, { possessive: true });
        return fmt`${configEmoji("ok")} Removed ${owner} permissions.`;
    }
}

export default PermRemoveAllCommand;
