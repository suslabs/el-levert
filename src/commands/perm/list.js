import PermissionManager from "../../managers/database/PermissionManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, join } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

function formatGroups(groups, startIndex = 0) {
    return join(
        groups.map((group, i) => fmt`${startIndex + i + 1}. ${group.formatUsers(true)}`),
        "\n"
    );
}

class PermListCommand {
    static defaultLimit = PermissionManager.defaultGroupLimit;
    static maxLimit = 50;

    static info = {
        name: "list",
        parent: "perm",
        subcommand: true,
        args: "[--page <num>] [--limit <num>] [--all]",
        description: "List all registered permission groups, their permission levels, and member users.",
        arguments: Paginator.getArguments({
            defaultLimit: PermListCommand.defaultLimit,
            maxLimit: PermListCommand.maxLimit
        })
    };

    async handler(ctx) {
        const paginationOpts = Paginator.getOptions(ctx, {
            defaultLimit: PermListCommand.defaultLimit,
            maxLimit: PermListCommand.maxLimit
        });

        if (paginationOpts.all) {
            const allRes = await getClient().permManager.listGroups({ fetchUsernames: true }, { all: true });

            if (allRes === null || Util.empty(allRes.items)) {
                return fmt(true)`${configEmoji("info")} ${bold("No")} permissions are registered.`;
            }

            const allGroups = allRes.items;

            const header = fmt(true)`${configEmoji("info")} Registered permissions:`;

            return await Paginator.dumpAll(ctx, {
                items: allGroups,
                dumpHeader: header,
                formatDump: items => formatGroups(items),
                filename: "permissions.txt"
            });
        }

        const initialRes = await getClient().permManager.listGroups({ fetchUsernames: true }, paginationOpts);

        if (initialRes === null || initialRes.totalCount === 0) {
            return fmt(true)`${configEmoji("info")} ${bold("No")} permissions are registered.`;
        }

        const header = fmt(true)`${configEmoji("info")} Registered permissions:`;

        return await new PageView({
            initialData: {
                items: initialRes.items,
                totalCount: initialRes.totalCount,
                page: paginationOpts.page ?? 1
            },
            defaultLimit: PermListCommand.defaultLimit,
            maxLimit: PermListCommand.maxLimit,

            fetch: async ({ page, limit, offset }) => {
                return await getClient().permManager.listGroups({ fetchUsernames: true }, { page, limit, offset });
            },

            render: (items, { page, pageSize }) => {
                const startIndex = (page - 1) * pageSize,
                    description = formatGroups(items, startIndex).render(true);

                return ReplyView.withEmbed(header, { description });
            },

            dumpHeader: header,
            formatDump: async () => {
                const { items: allGroups } = await getClient().permManager.listGroups(
                    { fetchUsernames: true },
                    { all: true }
                );
                return formatGroups(allGroups);
            },
            filename: "permissions.txt"
        }).send(ctx, { pageOptions: paginationOpts });
    }
}

export default PermListCommand;
