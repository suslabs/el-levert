import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

class ReminderRemoveAllCommand {
    static info = {
        name: "remove_all",
        aliases: ["delete_all"],
        parent: "reminder",
        subcommand: true,
        description: "Deletes all active scheduled reminders registered to your account."
    };

    async handler(ctx) {
        const removed = await getClient().reminderManager.removeAll(ctx.msg.author.id);

        if (removed) {
            return fmt`${configEmoji("info")} Removed all reminders.`;
        }

        return fmt`${configEmoji("info")} You don't have any reminders.`;
    }
}

export default ReminderRemoveAllCommand;
