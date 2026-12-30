import PermissionManager from "../../managers/database/PermissionManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, join } from "../../structures/text/format.js";

function formatGroups(groups, offset = 0) {
    return join(
        groups.map((group, i) => fmt`${offset + i + 1}. ${group.formatUsers(true)}`),
        "\n"
    );
}

class PermListCommand {
    static info = {
        name: "list",
        parent: "perm",
        subcommand: true,
        args: "[--page <num>] [--limit <num>] [--all]",
        description: "List all registered permission groups, their permission levels, and member users.",
        arguments: Paginator.getArguments()
    };

    async handler(ctx) {
        const header = fmt`${configEmoji("info")} Registered permissions:`;

        const view = new PageView({
            defaultLimit: PermissionManager.defaultGroupLimit,
            maxLimit: 50,
            fetch: page => getClient().permManager.listGroups({ fetchUsernames: true }, page),
            render: (items, { page, pageSize }) => {
                const offset = (page - 1) * pageSize;

                const embed = { description: formatGroups(items, offset) };
                return ReplyView.withEmbed(header, embed);
            },
            emptyMessage: fmt`${configEmoji("info")} ${bold("No")} permissions are registered.`,
            dumpHeader: header,
            formatDump: items => formatGroups(items),
            filename: "permissions.txt"
        });

        return await view.send(ctx);
    }
}

export default PermListCommand;
