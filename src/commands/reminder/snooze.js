import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import IntervalUtil from "../../util/date/IntervalUtil.js";

class ReminderSnoozeCommand {
    static info = {
        name: "snooze",
        aliases: ["delay"],
        parent: "reminder",
        subcommand: true,
        args: "[index] <duration>",
        summary: "Snooze an active reminder or delay the last received reminder.",
        description:
            "Snooze an active reminder or delay the last received reminder by a specified duration (e.g. 5m, 15m, 1h).",
        usage: "- [index]: Optional numerical index (1-based) of the reminder to snooze.\n- <duration>: Duration to delay the reminder by (e.g. 10m, 1h, 2d).",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "input",
                kind: "rest"
            }
        ]
    };

    async handler(ctx) {
        const rawArgs = ctx.arg("input");

        if (Util.empty(rawArgs)) {
            return this.formatUsageReply();
        }

        const parts = rawArgs.split(/\s+/),
            firstPart = Util.first(parts);

        let index = null,
            durationText = rawArgs;

        if (/^\d+$/.test(firstPart) && Util.multiple(parts)) {
            index = Util.parseInt(firstPart) - 1;
            durationText = parts.slice(1).join(" ");
        }

        if (Util.empty(durationText)) {
            return this.formatUsageReply();
        }

        const duration = IntervalUtil.parse(durationText);

        if (duration === null) {
            return fmt`${configEmoji("warn")} Invalid duration: ${code(durationText)}.`;
        }

        let reminder;

        try {
            reminder = await getClient().reminderManager.snooze(ctx.author.id, index, duration);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "No reminders to snooze":
                    return fmt`${configEmoji("warn")} You don't have any reminders to snooze.`;
                case "Reminder doesn't exist": {
                    const indexText = index !== null ? fmt`${bold(index + 1)} ` : "";
                    return fmt`${configEmoji("warn")} Reminder ${indexText}doesn't exist.`;
                }
                case "Invalid reminder index":
                    return fmt`${configEmoji("warn")} Invalid reminder index: ${bold(index + 1)}.`;
                default:
                    return fmt`${configEmoji("warn")} ${err.message}.`;
            }
        }

        const format = reminder.format(false);
        return fmt`${configEmoji("info")} Reminder snoozed until ${format}.`;
    }
}

export default ReminderSnoozeCommand;
