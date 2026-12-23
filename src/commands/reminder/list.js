import ReminderManager from "../../managers/database/ReminderManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReminderListView from "../../structures/views/ReminderListView.js";

import InteractionModes from "../../structures/interaction/InteractionModes.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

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

        let pageOptions = Paginator.getOptions(ctx, {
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
                items = entries.map((entry, i) => ReminderCommandUtil.createListEntry(entry, i + 1, now, true));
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
            const rows = (await manager.list({ user, now }, { all: true })).items;
            items = rows.map((reminder, i) => ReminderCommandUtil.createListEntry(reminder, i + 1, now));

            header = fmt`${configEmoji("info")} Your reminders: Numbers stay fixed for five minutes.`;
            emptyMessage = fmt`${configEmoji("info")} You have ${bold("no")} reminders.`;
        }

        const dumpHeader =
            pageOptions.all && !Util.empty(items)
                ? ReminderCommandUtil.formatListHeader(header, user, deleted)
                : header;

        const spec = {
            interactionMode: InteractionModes.authorOnly,
            emptyMessage,
            render: entries => ReminderCommandUtil.formatListReply(header, entries, user, deleted, Date.now()),
            dumpHeader,
            formatDump: entries => ReminderCommandUtil.formatList(entries, false, Date.now()),
            filename: deleted ? "deleted_reminders.txt" : "reminders.txt"
        };

        const interactive = !pageOptions.all && !Util.empty(items);

        let view;

        if (interactive) {
            const initial = Paginator.initialPage(items, pageOptions);
            pageOptions = initial.pageOptions;

            const initialData = initial.initialData;
            view = new ReminderListView(this.parentCmd, user, items, { ...spec, initialData }, { deleted });
        } else {
            view = new PageView({ ...spec, items });
        }

        const replyOptions = { fetchMessage: true, throwOnFailure: true },
            result = await view.send(ctx, { pageOptions, replyOptions });

        if (result == null) {
            return;
        }

        const sent = ctx.replied ? result : await ctx.reply(result, replyOptions);

        if (sent == null || (operation !== null && (!operation.active || operation.signal.aborted))) {
            return;
        }

        const entry = rememberList(items.map(item => item.id));

        if (interactive) {
            view.order = entry;
        }
    }
}

export default ReminderListCommand;
