import ReminderCommand from "./reminder.js";
import ReminderListView from "../../structures/views/ReminderListView.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

class ReminderInfoCommand {
    static info = {
        name: "info",
        parent: "reminder",
        subcommand: true,
        args: "<index>",
        description: "Inspect and manage one active reminder by its list number.",
        arguments: [ReminderCommand.indexArg, { name: "extra", kind: "rest" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const number = this.parentCmd.readIndex(ctx);

        if (number === null || !Util.empty(ctx.arg("extra"))) {
            return this.formatUsageReply();
        }

        const user = ctx.author.id,
            now = Date.now();

        let reminder;

        try {
            const target = Util.first(this.parentCmd.getTargets(user, [number]));
            reminder = await getClient().reminderManager.info(user, target, now);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} Reminder ${bold(number)} doesn't exist.`;
        }

        const item = ReminderCommandUtil.createListEntry(reminder, number, now),
            spec = { render: entries => ReminderCommandUtil.formatDetail(Util.first(entries), user, false, now) };

        const view = new ReminderListView(this.parentCmd, user, [item], spec, false, true);

        await view.sendDetail(ctx, item);
    }
}

export default ReminderInfoCommand;
