import { EmbedBuilder } from "discord.js";

import ReminderManager from "../../managers/database/ReminderManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";

function formatReminders(reminders, startIndex = 0, discord = true) {
    return reminders.map((reminder, i) => `${startIndex + i + 1}. On ${reminder.format(true, discord)}`).join("\n");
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
                return `${getEmoji("info")} You have **no** reminders.`;
            }

            const header = `${getEmoji("info")} Your reminders:`;

            return await new PageView({
                items: allReminders,
                defaultLimit: ReminderListCommand.defaultLimit,

                render: (items, { page, pageSize }) => {
                    const startIndex = (page - 1) * pageSize,
                        format = formatReminders(items, startIndex, true);

                    return {
                        content: header,
                        embeds: [new EmbedBuilder().setDescription(format)]
                    };
                },

                dumpHeader: header,
                formatDump: (items, discord = true) => formatReminders(items, 0, discord),
                filename: "reminders.txt"
            }).send(ctx, { pageOptions: paginationOpts });
        }

        const initialRes = await getClient().reminderManager.list({ user: ctx.msg.author.id }, paginationOpts);

        if (initialRes.totalCount === 0) {
            return `${getEmoji("info")} You have **no** reminders.`;
        }

        const header = `${getEmoji("info")} Your reminders:`;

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
                    format = formatReminders(items, startIndex, true);

                return {
                    content: header,
                    embeds: [new EmbedBuilder().setDescription(format)]
                };
            },

            dumpHeader: header,
            formatDump: async (items, discord = true) => {
                const { items: allReminders } = await getClient().reminderManager.list(
                    { user: ctx.msg.author.id },
                    { all: true }
                );
                return formatReminders(allReminders, 0, discord);
            },
            filename: "reminders.txt"
        }).send(ctx);
    }
}

export default ReminderListCommand;
