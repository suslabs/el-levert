import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

class TagChownCommand {
    static info = {
        name: "chown",
        aliases: ["transfer"],
        parent: "tag",
        subcommand: true,
        args: "<name> <new_owner>",
        description:
            "Transfers ownership of a tag to another user. Only the current tag owner or server moderators have permission to change tag ownership.",
        usage: "Supply a tag and a unique exact name, mention, ID, me or self. Quote names with spaces.",
        parser: {
            requireArgs: true
        },
        arguments: [{ name: "transfer", kind: "list", type: "string" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const [name, ...parts] = ctx.arg("transfer"),
            t_args = parts.join(" ");

        if (Util.empty(name)) {
            return this.formatUsageReply();
        }

        let t_name = name.toLowerCase();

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

        if (Util.empty(t_args)) {
            return fmt`${configEmoji("warn")} Invalid target user. You must specifically mention the target user.`;
        }

        const tag = await getClient().tagManager.fetch(t_name);

        if (tag === null) {
            return fmt`${configEmoji("warn")} Tag ${bold(t_name)} doesn't exist.`;
        }

        {
            const err = await this.parentCmd.checkOwner(tag, ctx, "edit");

            if (err !== null) {
                return err;
            }
        }

        const { target, error } = await UserCommandUtil.resolve(ctx, t_args, { live: true });

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        try {
            await getClient().tagManager.chown(tag, target.id, false, {
                actor: ctx.author.id
            });
        } catch (err) {
            if (err.name !== "TagError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        const owner = DiscordUtil.formatUser(target, null, {
            format: "owner"
        });

        return fmt`${configEmoji("ok")} Transferred tag ${bold(t_name)} to ${owner}.`;
    }
}

export default TagChownCommand;
