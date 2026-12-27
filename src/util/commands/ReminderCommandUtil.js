import ReplyView from "../../structures/views/ReplyView.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, list, paragraphs, timestamp } from "../../structures/text/format.js";

import Util from "../Util.js";
import ObjectUtil from "../ObjectUtil.js";
import ReminderSchedule from "../date/ReminderSchedule.js";

const ReminderCommandUtil = Object.freeze({
    createListEntry(row, number, now, deleted = false) {
        if (deleted) {
            return { ...row, number, at: row.reminder.getPendingTime(row.deletedAt) };
        }

        return { id: row.id, number, reminder: row, at: row.getPendingTime(now) };
    },

    formatDeliveryStatus(user) {
        const manager = getClient().reminderManager;

        if (manager.pollingDisabled) {
            return "Scheduled delivery is disabled.";
        } else if (manager.isDeliveryBlocked(user)) {
            return "Discord rejected delivery. Check your DM settings.";
        }

        return null;
    },

    formatListHeader(header, user, deleted) {
        if (deleted) {
            return header;
        }

        const status = ReminderCommandUtil.formatDeliveryStatus(user);
        return status === null ? header : fmt`${header}\n${configEmoji("warn")} ${status}`;
    },

    formatListReply(header, entries, user, deleted, now) {
        header = ReminderCommandUtil.formatListHeader(header, user, deleted);

        if (entries.every(entry => entry.reminder === null)) {
            header = fmt`${header}\nRequest a new list for current numbers.`;
        }

        const description = ReminderCommandUtil.formatList(entries, true, now);
        return ReplyView.withEmbed(header, { description });
    },

    formatList(entries, relative, now) {
        const items = entries.map(entry => {
            const { reminder, at, deletedAt } = entry;

            if (reminder === null) {
                return "Unavailable";
            }

            const time = reminder.format(at, false, relative),
                description = reminder.hasMessage ? fmt`${bold(reminder.msg)} — ${time}` : time;

            if (typeof deletedAt === "undefined") {
                return description;
            }

            const status = ReminderSchedule.recovery(reminder, now).status;
            return fmt`${description} · Deleted ${timestamp(deletedAt)} · ${status}`;
        });

        return list(items, { ordered: true, start: Util.first(entries).number });
    },

    formatDetail(item, user, deleted, now) {
        const { number, reminder, at, deletedAt } = item,
            header = fmt`${configEmoji("info")} Reminder ${bold(number)}:`;

        if (reminder === null) {
            return fmt`${header} This reminder is unavailable.`;
        }

        const sections = [reminder.format(at, true, true)];

        if (reminder.createdAt !== null) {
            sections.push(fmt`Created ${timestamp(reminder.createdAt)}`);
        }

        if (!reminder.isRecurring) {
            sections.push("One-time reminder");
        }

        if (deleted) {
            const { status, nextAt } = ReminderSchedule.recovery(reminder, now);
            sections.push(fmt`Deleted ${timestamp(deletedAt)} · ${status}`);

            if (nextAt !== null) {
                sections.push(fmt`Restorable for ${timestamp(nextAt)}`);
            }
        } else {
            const status = ReminderCommandUtil.formatDeliveryStatus(user);

            if (status !== null) {
                sections.push(status);
            }
        }

        return ReplyView.withEmbed(header, { description: paragraphs(sections) });
    },

    formatReminderReply(reminder, at, options) {
        options = ObjectUtil.guaranteeObject(options);

        const disabled = getClient().reminderManager.pollingDisabled,
            source = options.fromReply ? " from replied message" : "",
            added = disabled ? "Reminder saved for" : `You will be reminded${source} on`,
            header = options.number == null ? added : fmt`Updated reminder ${bold(options.number)}:`;

        const end = reminder.hasMessage ? "" : ".",
            status = disabled ? "\nScheduled delivery is disabled." : "";

        return fmt`${configEmoji("info")} ${header} ${reminder.format(at)}${end}${status}`;
    },

    formatSkipReply(result) {
        const { reminder, skippedAt, nextAt, ended } = result;

        const skipped = timestamp(skippedAt),
            status = getClient().reminderManager.pollingDisabled ? " Scheduled delivery is disabled." : "",
            message = reminder.hasMessage ? fmt`\n${bold(reminder.msg)}` : "";

        if (ended) {
            return fmt`${configEmoji("info")} Skipped occurrence on ${skipped}. That was the last occurrence, so the reminder ended.${status}${message}`;
        }

        const next = reminder.getTimestamp(nextAt);
        return fmt`${configEmoji("info")} Skipped occurrence on ${skipped}. Next occurrence: ${next}.${status}${message}`;
    },

    formatSnoozeReply(result) {
        const { reminder, recurring, nextRegularAt } = result;

        const time = reminder.getTimestamp(reminder.nextAt),
            next = nextRegularAt == null ? "" : fmt` Next regular occurrence: ${reminder.getTimestamp(nextRegularAt)}.`;

        const note = recurring ? " Only this occurrence moved." : "",
            status = getClient().reminderManager.pollingDisabled ? " Scheduled delivery is disabled." : "";

        const message = reminder.hasMessage ? fmt`\n${bold(reminder.msg)}` : "";

        return fmt`${configEmoji("info")} Reminder snoozed until ${time}.${note}${next}${status}${message}`;
    }
});

export default ReminderCommandUtil;
