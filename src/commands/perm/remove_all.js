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

        const find = Util.first(await getClient().findUsers(u_name, { sv_id: ctx.guildId }));

        if (typeof find === "undefined") {
            const name = code(u_name);

            if (getClient().permManager.isOwner(ctx.msg.author.id)) {
                let out = fmt`${configEmoji("warn")} User ${name} not found. Tried removing by verbatim input: ${name}`;

                const removed = await getClient().permManager.removeAll(u_name, {
                    actor: ctx.msg.author.id
                });

                if (!removed) {
                    out = fmt`${out}\nUser doesn't have any permissions.`;
                }

                return out.render(true);
            }

            return fmt(true)`${configEmoji("warn")} User ${name} not found.`;
        }

        const theirLevel = await getClient().permManager.maxLevel(find.user.id);

        {
            const action = fmt(false)`remove permissions of a user (${DiscordUtil.formatUser(find.user)})`,
                err = this.parentCmd.checkLevel(ctx, theirLevel, action);

            if (err !== null) {
                return err;
            }
        }

        const removed = await getClient().permManager.removeAll(find.user.id, {
            actor: ctx.msg.author.id
        });

        if (!removed) {
            const out = fmt(
                    true
                )`${configEmoji("info")} User ${DiscordUtil.formatUser(find.user)} doesn't have any permissions`,
                findIsOwner = getClient().permManager.isOwner(find.user.id);

            return out + (findIsOwner ? " other than being the bot owner." : ".");
        }

        const owner = DiscordUtil.formatUser(find.user, null, { possessive: true });
        return fmt(true)`${configEmoji("ok")} Removed ${owner} permissions.`;
    }
}

export default PermRemoveAllCommand;
