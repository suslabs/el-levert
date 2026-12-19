import ReminderManager from "../../managers/database/ReminderManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import InteractionModes from "../../structures/interaction/InteractionModes.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, list, timestamp } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ReminderSchedule from "../../util/date/ReminderSchedule.js";

function formatReminders(entries, relative, now) {
    const items = entries.map(({ reminder, at, deletedAt }) => {
        const time = reminder.format(at, false, relative),
            description = reminder.hasMessage ? fmt`${bold(reminder.msg)} — ${time}` : time;

        if (typeof deletedAt === "undefined") {
            return description;
        }

        const status = ReminderSchedule.recovery(reminder, now).status;
        return fmt`${description} · Deleted ${timestamp(deletedAt)} · ${status}`;
    });

    return list(items, { ordered: true, start: Util.first(entries).number });
}

class ReminderListCommand {
    static info = {
        name: "list",
        aliases: ["all"],
        parent: "reminder",
        subcommand: true,
        args: "[deleted] [--page <num>] [--limit <num>] [--all]",
        description:
            "List your reminders. Numbers stay fixed for five minutes after each list. Only you can navigate. Use DMs to keep the contents private.",
        usage: "Use deleted to see recoverable deletions when enabled. Active and deleted numbers expire independently. After expiry or a failed list, active commands use current order and restore requires a new deleted list. Use --all for a full export.",
        arguments: [...Paginator.getArguments(), { name: "kind", kind: "rest" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const kind = ctx.arg("kind"),
            deleted = kind.toLowerCase() === "deleted";

        if (!Util.empty(kind) && !deleted) {
            return this.formatUsageReply();
        }

        const pageOptions = Paginator.getOptions(ctx, {
            defaultLimit: ReminderManager.defaultListLimit,
            all: ReminderListCommand.info.aliases.includes(ctx.commandName) || undefined
        });

        const user = ctx.author.id,
            operation = ctx.operation,
            rememberList = this.parentCmd.beginList(user, deleted);

        const manager = getClient().reminderManager,
            now = Date.now();

        let items, header, emptyMessage;

        if (deleted) {
            try {
                const entries = await manager.listDeleted(user);
                items = entries.map((entry, i) => ({
                    ...entry,
                    number: i + 1,
                    at: entry.reminder.getPendingTime(entry.deletedAt)
                }));
            } catch (err) {
                if (err.name !== "ReminderError") {
                    throw err;
                }

                switch (err.message) {
                    case "Recovery disabled":
                        return fmt`${configEmoji("warn")} Reminder recovery is disabled.`;
                    default:
                        throw err;
                }
            }

            header = fmt`${configEmoji("info")} Deleted reminders from your last ${manager.restoreLimit} deletion${Util.s(manager.restoreLimit)}. Use ${this.prefix}reminder restore <index> within five minutes.`;
            emptyMessage = fmt`${configEmoji("info")} You have no deleted reminders available.`;
        } else {
            const result = await manager.list({ user, now }, { all: true });
            items = result.items.map((reminder, i) => ({
                number: i + 1,
                reminder,
                at: reminder.getPendingTime(now)
            }));

            header = fmt`${configEmoji("info")} Your reminders: Numbers stay fixed for five minutes.`;
            emptyMessage = fmt`${configEmoji("info")} You have ${bold("no")} reminders.`;
        }

        const view = new PageView({
            items,
            interactionMode: InteractionModes.authorOnly,
            emptyMessage,
            render: entries => ReplyView.withEmbed(header, { description: formatReminders(entries, true, now) }),
            dumpHeader: header,
            formatDump: entries => formatReminders(entries, false, now),
            filename: deleted ? "deleted_reminders.txt" : "reminders.txt"
        });

        const replyOptions = { fetchMessage: true, throwOnFailure: true },
            result = await view.send(ctx, { pageOptions, replyOptions });

        if (result == null) {
            return;
        }

        const sent = ctx.replied ? result : await ctx.reply(result, replyOptions);

        if (sent != null && (operation === null || (operation.active && !operation.signal.aborted))) {
            rememberList(items.map(item => (deleted ? item.id : item.reminder.id)));
        }
    }
}

export default ReminderListCommand;
