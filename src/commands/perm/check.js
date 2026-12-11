import { EmbedBuilder } from "discord.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, codeBlock, configEmoji, list } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

function formatGroups(groups) {
    if (Util.multiple(groups)) {
        return list(
            groups.map(group => group.format(true)),
            { ordered: true }
        );
    }

    return Util.first(groups).format();
}

class PermCheckCommand {
    static info = {
        name: "check",
        parent: "perm",
        subcommand: true,
        args: "[user]",
        description: "Show a user's assigned permission groups and effective permission level.",
        usage: "- [user]: Username, mention, or user ID to check permissions for (defaults to yourself).",
        arguments: [
            {
                name: "userName",
                kind: "positional",
                index: 0
            }
        ]
    };

    async handler(ctx) {
        let user = ctx.msg.author;

        if (!Util.empty(ctx.argsText)) {
            const u_name = ctx.arg("userName");

            const find = Util.first(await getClient().findUsers(u_name, { sv_id: ctx.guildId }));

            user = find?.user ?? {
                id: u_name,
                username: u_name
            };
        }

        const groups = await getClient().permManager.fetch(user.id);

        const subject = user === ctx.msg.author ? "You have" : fmt`User ${code(user.username)} has`;

        if (groups === null) {
            return fmt(true)`${configEmoji("info")} ${subject} ${bold("no")} permissions.`;
        }

        const maxLevel = await getClient().permManager.maxLevel(groups),
            header = fmt(true)`${configEmoji("info")} ${subject} the following permissions (Level: ${bold(maxLevel)}):`;

        const format = formatGroups(groups),
            embed = new EmbedBuilder().setDescription(codeBlock(format.render(false)).render(true));

        return {
            content: header,
            embeds: [embed]
        };
    }
}

export default PermCheckCommand;
