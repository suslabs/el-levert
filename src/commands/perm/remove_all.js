import { getClient } from "../../LevertClient.js";

import { fmt, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

class PermRemoveAllCommand {
    static info = {
        name: "remove_all",
        aliases: ["take"],
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<user>",
        description: "Revoke all permission groups assigned to a user.",
        usage: "Supply a unique exact name, mention, ID, me or self. Only the bot owner may recover a missing account by stored key.",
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

        const manager = getClient().permManager;

        const { target: targetUser, error } = await UserCommandUtil.resolve(ctx, u_name, {
            live: true,
            fallback: manager.isOwner(ctx.author.id)
        });

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        if (targetUser.missing) {
            const [fallbackId, idErr] = manager.checkUserId(targetUser.id, false);

            if (idErr !== null) {
                return fmt`${configEmoji("warn")} ${idErr}.`;
            }

            const removed = await manager.removeAll(fallbackId, { actor: ctx.author.id });

            const out = fmt`${configEmoji("warn")} User ${code(u_name)} not found. Tried removing by verbatim input: ${code(fallbackId)}`;

            return removed ? out : fmt`${out}\nUser doesn't have any permissions.`;
        }

        const theirLevel = await manager.maxLevel(targetUser.id);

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

        const removed = await manager.removeAll(targetUser.id, {
            actor: ctx.author.id
        });

        if (!removed) {
            const targetIsOwner = manager.isOwner(targetUser.id),
                s = targetIsOwner ? " other than being the bot owner." : ".";

            return fmt`${configEmoji("info")} User ${DiscordUtil.formatUser(targetUser)} doesn't have any permissions${s}`;
        }

        const owner = DiscordUtil.formatUser(targetUser, null, { possessive: true });
        return fmt`${configEmoji("ok")} Removed ${owner} permissions.`;
    }
}

export default PermRemoveAllCommand;
