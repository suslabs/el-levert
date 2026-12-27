import ReminderCommand from "./reminder.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

class ReminderEditCommand {
    static info = {
        name: "edit",
        aliases: ["change", "modify"],
        parent: "reminder",
        subcommand: true,
        args: "<index> [date] [--every <interval>] [--until <date> | --for <duration>] [--clear-every] [--clear-end]",
        description:
            "Change a reminder's schedule by list number. To change its message, delete and recreate the reminder.",
        usage: 'Use the same dates as add. Set an inclusive cutoff with until or for, even on its own. Examples: 2 for 3 days, 2 --until "tomorrow at 18:00", 2 --every 2h --for 3d. Use --clear-end to remove the cutoff or --clear-every to keep just the pending occurrence.',
        arguments: [
            ReminderCommand.everyArg,
            { name: "until", kind: "option" },
            { name: "for", kind: "option" },
            { name: "clearEvery", kind: "flag", aliases: ["clear-every", "clear-interval", "once"] },
            { name: "clearEnd", kind: "flag", aliases: ["clear-end"] },
            ReminderCommand.indexArg,
            { name: "date", kind: "rest" }
        ]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const number = this.parentCmd.readIndex(ctx),
            { index: _, date, ...options } = ctx.arg();

        if (
            number === null ||
            (Util.empty(date) && Object.values(options).every(value => typeof value === "undefined"))
        ) {
            return this.formatUsageReply();
        }

        const { intent, error } = this.parentCmd.parseSchedule(date, options);

        if (error) {
            return error;
        }

        const user = ctx.author.id;

        let result;

        try {
            const target = Util.first(this.parentCmd.resolveTargets(ctx, [number]));
            result = await getClient().reminderManager.edit(user, target, intent);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Reminder doesn't exist":
                    return fmt`${configEmoji("warn")} Reminder ${bold(number)} doesn't exist.`;
                case "Reminder changed":
                    return fmt`${configEmoji("warn")} Reminder ${bold(number)} changed. Open its current details again.`;
                case "Invalid start time":
                    return fmt`${configEmoji("warn")} Can't set a reminder for a time in the past.`;
                case "Invalid reminder interval":
                    return fmt`${configEmoji("warn")} Invalid recurring interval.`;
                case "Invalid reminder end time":
                    return fmt`${configEmoji("warn")} The repeat end must be on or after the first reminder.`;
                default:
                    throw err;
            }
        }

        const { reminder, changed } = result;

        if (!changed) {
            let message;

            if (intent.interval === null && reminder.interval === null) {
                message = "This reminder is already one-time.";
            } else if (intent.end === null && reminder.end === null) {
                message = "This reminder has no cutoff.";
            } else {
                message = "The reminder schedule is unchanged.";
            }

            return fmt`${configEmoji("info")} ${message}`;
        }

        const reply = ReminderCommandUtil.formatReminderReply(reminder, reminder.getPendingTime(intent.now), {
            number
        });
        await this.parentCmd.finishAction(ctx, reply);

        return reply;
    }
}

export default ReminderEditCommand;
