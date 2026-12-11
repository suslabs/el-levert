import ReminderManager from "../../managers/database/ReminderManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, list } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

function formatReminders(reminders, startIndex = 0) {
    const items = reminders.map(reminder => fmt`On ${reminder.format()}`);
    return list(items, { ordered: true, start: startIndex + 1 });
}

class ReminderListCommand {
    static defaultLimit = ReminderManager.defaultListLimit;

    static info = {
        name: "list",
        aliases: ["all"],
        parent: "reminder",
        subcommand: true,
        args: "[--page <num>] [--limit <num>] [--all]",
        description: "List all active scheduled reminders for your account.",
        arguments: [...Paginator.getArguments({ defaultLimit: ReminderListCommand.defaultLimit })]
    };

    async handler(ctx) {
        const paginationOpts = Paginator.getOptions(ctx, {
            defaultLimit: ReminderListCommand.defaultLimit,
            all: ReminderListCommand.info.aliases.includes(ctx.commandName) || undefined
        });

        if (paginationOpts.all) {
            const { items: allReminders } = await getClient().reminderManager.list(
                { user: ctx.msg.author.id },
                { all: true }
            );

            if (Util.empty(allReminders)) {
                return fmt(true)`${configEmoji("info")} You have ${bold("no")} reminders.`;
            }

            const header = fmt(true)`${configEmoji("info")} Your reminders:`;

            return await Paginator.dumpAll(ctx, {
                items: allReminders,
                dumpHeader: header,
                formatDump: items => formatReminders(items),
                filename: "reminders.txt"
            });
        }

        const initialRes = await getClient().reminderManager.list({ user: ctx.msg.author.id }, paginationOpts);

        if (initialRes.totalCount === 0) {
            return fmt(true)`${configEmoji("info")} You have ${bold("no")} reminders.`;
        }

        const header = fmt(true)`${configEmoji("info")} Your reminders:`;

        return await new PageView({
            initialData: {
                items: initialRes.items,
                totalCount: initialRes.totalCount,
                page: paginationOpts.page ?? 1
            },
            defaultLimit: ReminderListCommand.defaultLimit,

            fetch: async ({ page, limit, offset }) => {
                return await getClient().reminderManager.list({ user: ctx.msg.author.id }, { page, limit, offset });
            },

            render: (items, { page, pageSize }) => {
                const startIndex = (page - 1) * pageSize,
                    description = formatReminders(items, startIndex).render(true);

                return ReplyView.withEmbed(header, { description });
            },

            dumpHeader: header,
            formatDump: async () => {
                const { items: allReminders } = await getClient().reminderManager.list(
                    { user: ctx.msg.author.id },
                    { all: true }
                );
                return formatReminders(allReminders);
            },
            filename: "reminders.txt"
        }).send(ctx, { pageOptions: paginationOpts });
    }
}

export default ReminderListCommand;
