import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, codeBlock, configEmoji, list } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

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
        usage: "- [user]: Name, mention or ID. Omit for yourself or use me or self. Quote names containing spaces.",
        arguments: [
            {
                name: "userName",
                kind: "positional",
                index: 0
            }
        ]
    };

    async handler(ctx) {
        const { target, error } = await UserCommandUtil.resolve(ctx, ctx.arg("userName"), {
            defaultSelf: true,
            fallback: true
        });

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        const subject = target.isSelf ? "You have" : fmt`User ${code(target.username)} has`;

        const manager = getClient().permManager,
            groups = await manager.fetch(target.id);

        if (groups === null) {
            return fmt`${configEmoji("info")} ${subject} ${bold("no")} permissions.`;
        }

        const maxLevel = await manager.maxLevel(groups);

        const header = fmt`${configEmoji("info")} ${subject} the following permissions (Level: ${bold(maxLevel)}):`,
            format = formatGroups(groups);

        const embed = { description: codeBlock(format.render(false)) };

        return {
            content: header,
            embeds: [embed]
        };
    }
}

export default PermCheckCommand;
