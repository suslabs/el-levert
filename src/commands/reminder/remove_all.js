import ConfirmationPrompt from "../../structures/views/ConfirmationPrompt.js";
import ReminderUndoPrompt from "../../structures/views/ReminderUndoPrompt.js";

import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class ReminderRemoveAllCommand {
    static info = {
        name: "remove_all",
        aliases: ["delete_all"],
        parent: "reminder",
        subcommand: true,
        args: "[--skip]",
        description:
            "Remove all active reminders after confirmation. Use --skip to remove immediately. Deleted reminders remain in the audit when enabled.",
        arguments: [ConfirmationPrompt.skipArg, { name: "extra", kind: "rest" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid || !Util.empty(ctx.arg("extra"))) {
            return this.formatUsageReply();
        }

        const manager = getClient().reminderManager,
            user = ctx.author.id;

        const prompt = ConfirmationPrompt.fromContext(ctx);

        let ids;

        if (prompt === null) {
            const items = (await manager.list({ user }, { all: true })).items;

            if (Util.empty(items)) {
                return fmt`${configEmoji("info")} You don't have any reminders.`;
            }

            ids = items.map(row => row.id);

            if (!ctx.arg("skip")) {
                const recovery = this.parentCmd.formatRecovery(items.length),
                    confirmation = new ConfirmationPrompt(this, ids, { args: "", label: "Remove all" });

                await confirmation.send(ctx, fmt`Remove all ${items.length} reminder${Util.s(items)}? ${recovery}`);
                return;
            }
        } else {
            ids = await prompt.confirm(ctx, this);

            if (ids === null) {
                return fmt`${configEmoji("warn")} This confirmation is no longer valid. Request removal again.`;
            }
        }

        let removed;

        try {
            removed = await manager.removeAll(user, ids);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            switch (err.message) {
                case "Reminders changed":
                    return fmt`${configEmoji("warn")} Your reminders changed. Nothing was removed. Request removal again.`;
                default:
                    throw err;
            }
        }

        const { count, deletionIds } = removed,
            recovery = this.parentCmd.formatRecovery(count);

        const reply = fmt`${configEmoji("info")} Removed all ${count} reminder${Util.s(count)}. ${recovery}`;
        return await ReminderUndoPrompt.offer(ctx, reply, deletionIds);
    }
}

export default ReminderRemoveAllCommand;
