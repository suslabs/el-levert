import ReminderCommand from "./reminder.js";
import ReminderUndoPrompt from "../../structures/views/ReminderUndoPrompt.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DateUtil from "../../util/date/DateUtil.js";

class ReminderRestoreCommand {
    static info = {
        name: "restore",
        parent: "reminder",
        subcommand: true,
        args: "<index> [index ...] [--at <date>]",
        description: "Restore your recent deletions together. Requires auditing and a positive recovery limit.",
        usage: 'Use list deleted first and select its numbers within five minutes. For one past one-time reminder, supply a new time, for example 2 --at "tomorrow at 18:00". Ended series require a new reminder.',
        arguments: [{ name: "at", kind: "option" }, ReminderCommand.indicesArg]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const view = ctx.interactionContext?.session.view,
            undo = view instanceof ReminderUndoPrompt;

        const indices = undo ? null : this.parentCmd.readIndices(ctx),
            date = ctx.arg("at");

        if (undo) {
            if (!Util.empty(ctx.argsText)) {
                return this.formatUsageReply();
            }
        } else if (indices === null || (typeof date !== "undefined" && Util.multiple(indices))) {
            return this.formatUsageReply();
        }

        const now = Date.now(),
            at = typeof date === "undefined" ? null : DateUtil.parse(date, { complete: true, now });

        if (typeof date !== "undefined" && at === null) {
            return fmt`${configEmoji("warn")} Invalid replacement time.`;
        }

        const user = ctx.author.id,
            manager = getClient().reminderManager;

        if (manager.restoreLimit === 0) {
            if (undo) {
                await view.retire();
            }

            return fmt`${configEmoji("warn")} Reminder recovery is disabled.`;
        }

        let restored;

        try {
            const targets = undo ? view.targets(ctx, this) : this.parentCmd.resolveTargets(ctx, indices, true);
            restored = await manager.restore(user, targets, { now, at });
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            if (undo) {
                await view.retire();
                const list = code(`${this.prefix}r list deleted`);
                return fmt`${configEmoji("warn")} Undo is no longer available. Nothing was restored. Run ${list}.`;
            }

            const list = code(`${this.prefix}r list deleted`);

            switch (err.message) {
                case "Recovery disabled":
                    return fmt`${configEmoji("warn")} Reminder recovery is disabled.`;
                case "Deleted list required":
                    return fmt`${configEmoji("warn")} Use ${list} first. Its numbers last five minutes.`;
                case "Deleted reminder unavailable":
                    return fmt`${configEmoji("warn")} Deleted reminder ${bold(err.ref)} is unavailable. Nothing was restored. Run ${list} again.`;
                case "Recurrence ended":
                    return fmt`${configEmoji("warn")} Reminder ${bold(err.ref)} has ended. Nothing was restored. Create a new reminder with ${this.prefix}r add.`;
                case "Replacement time required": {
                    const command = code(`${this.prefix}r restore ${err.ref} --at "tomorrow at 18:00"`);
                    return fmt`${configEmoji("warn")} Reminder ${bold(err.ref)} is past due. Nothing was restored. Choose a future time with ${command}.`;
                }
                case "Invalid replacement time":
                    return fmt`${configEmoji("warn")} Only a past one-time reminder can take a new future time. Nothing was restored.`;
                default:
                    return fmt`${configEmoji("warn")} ${err.message} Nothing was restored.`;
            }
        }

        if (undo) {
            await view.retire();
        }

        await ReminderUndoPrompt.retireUnavailable(user);

        const status = manager.pollingDisabled ? " Scheduled delivery is disabled." : "",
            header = fmt`${configEmoji("info")} Restored ${restored.length} reminder${Util.s(restored)}. Run ${this.prefix}r list for active numbers.${status}`;

        const reply = await this.parentCmd.formatBatch(ctx, header, restored, indices, now);
        await this.parentCmd.finishAction(ctx, reply);

        return reply;
    }
}

export default ReminderRestoreCommand;
