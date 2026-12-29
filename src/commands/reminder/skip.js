import ReminderCommand from "./reminder.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

class ReminderSkipCommand {
    static info = {
        name: "skip",
        parent: "reminder",
        subcommand: true,
        args: "<index>",
        summary: "Skip the next occurrence of a recurring reminder.",
        description:
            "Marks the next upcoming occurrence of a recurring reminder as done and advances it by one interval. If it was the final occurrence, the reminder ends.",
        usage: "Use the reminder number from list, for example 2.",
        parser: { requireArgs: true },
        arguments: [ReminderCommand.indexArg]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().syntaxValid) {
            return this.formatUsageReply();
        }

        const number = this.parentCmd.readIndex(ctx);

        if (number === null) {
            return this.formatUsageReply();
        }

        const user = ctx.author.id;

        let result;

        try {
            const target = Util.first(this.parentCmd.resolveTargets(ctx, [number]));
            result = await getClient().reminderManager.skip(user, target);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Reminder doesn't exist":
                    return fmt`${configEmoji("warn")} Reminder ${bold(number)} doesn't exist.`;
                case "Reminder changed":
                    return fmt`${configEmoji("warn")} Reminder ${bold(number)} changed. Open its current details again.`;
                case "Only recurring reminders can be skipped":
                    return fmt`${configEmoji("warn")} Only recurring reminders can be skipped.`;
                case "No upcoming occurrence to skip":
                    return fmt`${configEmoji("warn")} This reminder has no upcoming occurrence to skip.`;
                default:
                    throw err;
            }
        }

        const reply = ReminderCommandUtil.formatSkipReply(result);

        await this.parentCmd.finishAction(ctx, reply);
        return reply;
    }
}

export default ReminderSkipCommand;
