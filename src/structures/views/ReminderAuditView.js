import PageView from "./PageView.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../text/format.js";

class ReminderAuditView extends PageView {
    constructor(command, spec) {
        super({ ...spec, interactionMode: InteractionModes.authorOnly });

        this.command = command;
    }

    async handleInteraction(ctx) {
        const actor = ctx.interactionContext.user.id,
            level = await getClient().permManager.maxLevel(actor);

        const parent = getClient().commandManager.searchCommands("reminder"),
            command = parent?.getSubcmd("audit");

        if (command !== this.command || command.canExecute(level) !== true) {
            await this.destroy();
            await ctx.reply(fmt`${configEmoji("warn")} This audit is no longer available.`, { ephemeral: true });
            return true;
        }

        return await super.handleInteraction(ctx);
    }
}

export default ReminderAuditView;
