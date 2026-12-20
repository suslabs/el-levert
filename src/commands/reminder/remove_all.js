import ReminderRemovalPrompt from "../../structures/views/ReminderRemovalPrompt.js";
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
        description:
            "Remove all active reminders after confirmation. A changed set requires a new confirmation. Deleted reminders remain in the audit when enabled."
    };

    async handler(ctx) {
        if (!Util.empty(ctx.argsText)) {
            return this.formatUsageReply();
        }

        const manager = getClient().reminderManager,
            user = ctx.author.id;

        const session = ctx.interactionContext?.session;

        if (!(session?.view instanceof ReminderRemovalPrompt)) {
            const items = (await manager.list({ user }, { all: true })).items;

            if (Util.empty(items)) {
                return fmt`${configEmoji("info")} You don't have any reminders.`;
            }

            const ids = items.map(row => row.id),
                recovery = this.parentCmd.formatRecovery(items.length);

            const prompt = new ReminderRemovalPrompt(this, ids);

            await prompt.send(ctx, fmt`Remove all ${items.length} reminder${Util.s(items)}? ${recovery}`);
            return;
        }

        const prompt = session.view,
            ids = prompt.confirm(ctx, this);

        if (ids === null) {
            return fmt`${configEmoji("warn")} This confirmation is no longer valid. Request removal again.`;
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
        } finally {
            await prompt.clearControls(session);
        }

        const { count, deletionIds } = removed,
            recovery = this.parentCmd.formatRecovery(count);

        const reply = fmt`${configEmoji("info")} Removed all ${count} reminder${Util.s(count)}. ${recovery}`;
        return await ReminderUndoPrompt.offer(ctx, reply, deletionIds);
    }
}

export default ReminderRemoveAllCommand;
