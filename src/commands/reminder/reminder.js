import UserTracker from "../../handlers/discord/tracker/UserTracker.js";
import Paginator from "../../structures/components/Paginator.js";
import ReminderListView from "../../structures/views/ReminderListView.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, paragraphs } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ReminderSchedule from "../../util/date/ReminderSchedule.js";

import ReminderError from "../../errors/ReminderError.js";

function listKey(user, deleted) {
    return deleted ? `deleted:${user}` : user;
}

class ReminderCommand {
    static listTimeout = 5 * Util.durationMillis.minute;
    static minInterval = Util.durationMillis.minute;

    static everyArg = { name: "every", kind: "option", aliases: ["interval", "repeat", "recurring"], shorthand: "e" };
    static indexArg = { name: "index", kind: "positional", type: "integer", required: true, valid: { min: 1 } };
    static indicesArg = { name: "indices", kind: "list", type: "integer" };

    static info = {
        name: "reminder",
        aliases: ["r"],
        args: "<subcommand> [args]",
        description: "Manage personal reminders. Set timed notifications to be delivered to you in Discord.",
        usage: "Choose a subcommand below. Use a DM to keep your list private. When auditing is enabled, administrators can see changes including deleted reminders.",
        subcommands: ["add", "edit", "list", "info", "remove", "remove_all", "snooze", "restore", "audit"]
    };

    load() {
        if (!getConfig().enableReminders) {
            return false;
        }

        this._lastLists = new UserTracker(ReminderCommand.listTimeout);
        return true;
    }

    unload() {
        this._lastLists?.destroy();
        delete this._lastLists;
    }

    handler(ctx) {
        const help = fmt`${configEmoji("info")} ${this.formatSubcmdHelp(ctx.perm)}`;

        const examples = [];

        for (const command of this.getSubcmds(ctx.perm)) {
            switch (command.name) {
                case "add":
                    examples.push(code(`${this.prefix}r add at 4pm every day "Task"`));

                    break;
                case "remove":
                    examples.push(code(`${this.prefix}r remove 2 4`));

                    break;
                case "list":
                    if (getClient().reminderManager.restoreLimit > 0) {
                        examples.push(code(`${this.prefix}r list deleted`));
                    }

                    break;
            }
        }

        return paragraphs([help, ...examples]);
    }

    beginList(user, deleted = false) {
        const tracker = this._lastLists,
            id = listKey(user, deleted);

        tracker.removeUser(id);

        return ids => {
            if (tracker === this._lastLists) {
                const entry = { id, ids };
                tracker.addUser(entry);

                return entry;
            }

            return null;
        };
    }

    ownsList(user, entry, deleted) {
        return entry !== null && this._lastLists?.getUser(listKey(user, deleted)) === entry;
    }

    resolveTargets(ctx, indices, deleted = false) {
        const view = ctx.interactionContext?.session.view;

        if (view instanceof ReminderListView) {
            return view.targets(ctx, indices, deleted);
        }

        return this.getTargets(ctx.author.id, indices, deleted);
    }

    async finishAction(ctx, reply) {
        const view = ctx.interactionContext?.session.view;

        if (view instanceof ReminderListView) {
            await view.committed(ctx, reply);
        }
    }

    getTargets(user, indices, deleted = false) {
        const entry = this._lastLists.getUser(listKey(user, deleted));

        if (deleted && entry === null) {
            throw new ReminderError("Deleted list required");
        }

        return indices.map(number => {
            const idx = number - 1;

            if (entry === null) {
                return { idx };
            } else if (idx >= entry.ids.length) {
                const msg = deleted ? "Deleted reminder unavailable" : "Reminder doesn't exist";
                throw new ReminderError(msg, number);
            }

            return { idx, id: entry.ids[idx] };
        });
    }

    readIndex(ctx) {
        const { valid, value, input } = ctx.arg("index", { validate: true });

        if (!valid || !/^\d+$/.test(input)) {
            return null;
        }

        const idx = Util.first(getClient().reminderManager.checkIndex(value - 1, false));
        return idx === null ? null : value;
    }

    readIndices(ctx) {
        const { valid, input, value } = ctx.arg("indices", { validate: true });

        if (!valid || Util.empty(value) || ArrayUtil.hasDuplicates(value)) {
            return null;
        }

        const validIndices = value.every(
            (number, i) =>
                /^\d+$/.test(input[i]) && Util.first(getClient().reminderManager.checkIndex(number - 1, false)) !== null
        );

        return validIndices ? value : null;
    }

    parseSchedule(date, options) {
        const intent = ReminderSchedule.parse(date, options);

        if (intent === null) {
            const error =
                typeof options.every === "undefined"
                    ? fmt`${configEmoji("warn")} Invalid date or conflicting schedule options.`
                    : fmt`${configEmoji("warn")} Invalid recurring interval or conflicting schedule options.`;

            return { error };
        } else if (typeof intent.interval === "number" && intent.interval < ReminderCommand.minInterval) {
            const min = Util.duration(ReminderCommand.minInterval, { format: true });
            return { error: fmt`${configEmoji("warn")} Repeat interval must be at least ${min}.` };
        }

        return { intent };
    }

    formatReminderReply(reminder, at, options) {
        options = ObjectUtil.guaranteeObject(options);

        const disabled = getClient().reminderManager.pollingDisabled,
            source = options.fromReply ? " from replied message" : "",
            added = disabled ? "Reminder saved for" : `You will be reminded${source} on`,
            header = options.number == null ? added : fmt`Updated reminder ${bold(options.number)}:`;

        const end = reminder.hasMessage ? "" : ".",
            status = disabled ? "\nScheduled delivery is disabled." : "";

        return fmt`${configEmoji("info")} ${header} ${reminder.format(at)}${end}${status}`;
    }

    formatRecovery(count) {
        const limit = getClient().reminderManager.restoreLimit;

        if (limit === 0) {
            return "Personal recovery is disabled.";
        }

        const included = Math.min(count, limit),
            command = code(`${this.prefix}r list deleted`);
        return fmt`${included} of ${count} fit in your last ${limit} deletion${Util.s(limit)}. Older entries may fall outside this window. Check ${command} for availability.`;
    }

    formatBatch(ctx, header, rows, indices, now) {
        return Paginator.dumpAll(ctx, {
            items: rows,
            dumpHeader: header,
            formatDump: items =>
                paragraphs(
                    items.map((row, i) => {
                        const at = row.getPendingTime(now);
                        return indices === null ? row.format(at) : fmt`${bold(indices[i])}. ${row.format(at)}`;
                    })
                ),
            filename: "reminders.txt"
        });
    }
}

export default ReminderCommand;
