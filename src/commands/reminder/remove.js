import ReminderCommand from "./reminder.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class ReminderRemoveCommand {
    static info = {
        name: "remove",
        aliases: ["unset", "delete"],
        parent: "reminder",
        subcommand: true,
        args: "<index> [index ...]",
        description:
            "Remove one or more active reminders together. When auditing is enabled administrators can still see their history.",
        usage: "Use numbers separated by spaces, for example 2 4. If any selection is unavailable, none are removed.",
        parser: { requireArgs: true },
        arguments: [ReminderCommand.indicesArg]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().syntaxValid) {
            return this.formatUsageReply();
        }

        const indices = this.parentCmd.readIndices(ctx);

        if (indices === null) {
            return this.formatUsageReply();
        }

        const user = ctx.author.id,
            now = Date.now();

        let removed;

        try {
            const targets = this.parentCmd.getTargets(user, indices);
            removed = await getClient().reminderManager.remove(user, targets);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Reminder doesn't exist":
                    return fmt`${configEmoji("warn")} Reminder ${bold(err.ref)} doesn't exist. Nothing was removed.`;
                default:
                    throw err;
            }
        }

        if (Util.empty(removed)) {
            return fmt`${configEmoji("info")} You don't have any reminders.`;
        }

        const recovery = this.parentCmd.formatRecovery(removed.length),
            header = fmt`${configEmoji("info")} Removed ${removed.length} reminder${Util.s(removed)}. ${recovery}`;

        return await this.parentCmd.formatBatch(ctx, header, removed, indices, now);
    }
}

export default ReminderRemoveCommand;
