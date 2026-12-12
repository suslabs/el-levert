import { getClient } from "../../LevertClient.js";

import { fmt, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ReminderSchedule from "../../util/date/ReminderSchedule.js";
import IntervalUtil from "../../util/date/IntervalUtil.js";

const messageRegex = /(.+?)\s*(?:(?:(['"`])((?:[^\2\\]|\\.)*?)\2)|$)/;

class ReminderAddCommand {
    static info = {
        name: "add",
        aliases: ["set", "create"],
        parent: "reminder",
        subcommand: true,
        args: '<date> ["message"] [--every <interval>]',
        description:
            "Create a scheduled or recurring reminder. The date can be a relative duration (e.g. 10m, 2h, 3d), a timestamp, or a recurring interval (e.g. every 10d 12:46, 12:46 every 1d, daily at 12:46). Recurrences can end after a duration or on a date (e.g. every 1 month for 1 month, every day until 2027). An initial date/time can also be combined with the --every option to schedule recurring notifications. When run as a reply with no message text, extracts the replied message content.",
        usage: '- <date>: When to trigger the reminder (e.g. 1h, 30m, 12:46, tomorrow at 18:00, every 10d 12:46, 12:46 every 1d). Add `for <duration>` or `until <date>` to limit a recurrence.\n- ["message"]: Optional message text enclosed in quotes (or reply to a message).\n- --every, --interval, -e <interval>: Recurrence interval for repeated reminders (e.g. 1d, 2h, 10d).',
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "every",
                kind: "option",
                aliases: ["interval", "repeat", "recurring"],
                shorthand: "e"
            },
            {
                name: "date",
                reader: {
                    kind: "match",
                    pattern: messageRegex,
                    index: 1
                }
            },
            {
                name: "quote",
                reader: {
                    kind: "match",
                    pattern: messageRegex,
                    index: 2
                }
            },
            {
                name: "message",
                reader: {
                    kind: "match",
                    pattern: messageRegex,
                    index: 3
                }
            }
        ]
    };

    async handler(ctx) {
        const date = ctx.arg("date"),
            every = ctx.arg("every");

        if (Util.empty(date)) {
            return this.formatUsageReply();
        }

        const interval = Util.empty(every) ? null : IntervalUtil.parse(every, true);

        if (Util.nonemptyString(every) && interval === null) {
            return fmt`${configEmoji("warn")} Invalid recurring interval: ${code(every)}.`;
        }

        const parsed = ReminderSchedule.parse(date, interval);

        if (parsed === null) {
            return fmt`${configEmoji("warn")} Invalid date: ${code(date)}.`;
        }

        const intervalError = this.parentCmd.checkInterval(parsed.interval);

        if (intervalError !== null) {
            return intervalError;
        }

        let message = ctx.arg("message"),
            quote = ctx.arg("quote");

        if (typeof message === "string" && typeof quote === "string") {
            message = message.replaceAll("\\" + quote, quote);
        }

        let fromReply;
        ({ message, fromReply } = this.parentCmd.resolveMessage(ctx, message));

        {
            let err;
            [message, err] = getClient().reminderManager.checkMessage(message, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        let reminder;

        try {
            reminder = await getClient().reminderManager.add(
                ctx.msg.author.id,
                parsed.date,
                message,
                true,
                parsed.interval,
                parsed.end
            );
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Invalid start time":
                    return fmt`${configEmoji("warn")} Can't add a reminder for a time in the past.`;
                case "Invalid reminder interval":
                    return fmt`${configEmoji("warn")} Invalid recurring interval.`;
                case "Invalid reminder end time":
                    return fmt`${configEmoji("warn")} The repeat end date must be on or after the first reminder.`;
                default:
                    return fmt`${configEmoji("warn")} ${err.message}.`;
            }
        }

        return this.parentCmd.formatReminderReply(reminder, parsed, { fromReply });
    }
}

export default ReminderAddCommand;
