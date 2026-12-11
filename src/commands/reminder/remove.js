import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

class ReminderRemoveCommand {
    static info = {
        name: "remove",
        aliases: ["unset", "delete"],
        parent: "reminder",
        subcommand: true,
        args: "<index>",
        description: "Delete an active reminder by its 1-based list index.",
        usage: "- <index>: Numerical index of the reminder to remove from your list.",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "index",
                from: "argsText",
                type: "integer",
                required: true,
                valid: {
                    min: 1
                }
            }
        ]
    };

    async handler(ctx) {
        const idxRes = ctx.arg("index", { validate: true });

        if (!idxRes.valid) {
            return this.formatUsageReply("index");
        }

        let index = idxRes.value,
            dbIdx = index - 1;

        {
            let err;
            [dbIdx, err] = getClient().reminderManager.checkIndex(dbIdx, false);

            if (err !== null) {
                return `${getEmoji("warn")} ${err}.`;
            }
        }

        let removed = false;

        try {
            const reminder = await getClient().reminderManager.remove(ctx.msg.author.id, dbIdx);
            removed = reminder !== null;
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Reminder doesn't exist":
                    return fmt(true)`${configEmoji("warn")} Reminder ${bold(index)} doesn't exist.`;
                default:
                    return `${getEmoji("warn")} ${err.message}.`;
            }
        }

        if (!removed) {
            return `${getEmoji("info")} You don't have any reminders.`;
        }

        return fmt(true)`${configEmoji("info")} Removed reminder ${bold(index)}.`;
    }
}

export default ReminderRemoveCommand;
