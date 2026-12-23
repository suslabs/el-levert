import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ReminderSchedule from "../../util/date/ReminderSchedule.js";

import ReminderError from "../../errors/ReminderError.js";

class ReminderUndoPrompt extends InteractiveView {
    static customIdPrefix = "reminder-undo";

    static async offer(ctx, body, ids) {
        let available;

        try {
            available = await ReminderUndoPrompt._refresh(ctx.author.id, ids);
        } catch (err) {
            getLogger().error("Could not check reminder recovery after deletion:", err);
            return body;
        }

        if (Util.empty(ids) || !ids.every(id => available.has(id))) {
            return body;
        }

        const parent = getClient().commandManager.searchCommands("reminder"),
            restore = parent?.getSubcmd("restore");

        if (restore == null) {
            return body;
        }

        const prompt = new ReminderUndoPrompt(restore, ids);

        await prompt.send(ctx, body);
    }

    static async retireUnavailable(user) {
        try {
            await ReminderUndoPrompt._refresh(user, []);
        } catch (err) {
            getLogger().error("Could not refresh reminder undo controls:", err);
        }
    }

    constructor(command, ids) {
        super({ interactionMode: InteractionModes.authorOnly });

        this.command = command;
        this.ids = ids;
    }

    send(ctx, body) {
        return this.publish(ctx, () => {
            const row = new ControlRowComponent([
                new ButtonComponent({ id: this.buildCustomId("undo"), label: "Undo" })
            ]);

            return ReplyView.compose(body, row);
        });
    }

    handleInteraction(ctx) {
        const interaction = ctx.interactionContext;

        if (interaction.componentId.action !== "undo" || interaction.interaction.isModalSubmit()) {
            return false;
        }

        return interaction.runAction(async () => {
            if (interaction.deferredUpdate) {
                return true;
            }

            return await interaction.executeCommand("reminder", "restore");
        });
    }

    targets(ctx, command) {
        const { session, componentId } = ctx.interactionContext;

        if (command !== this.command || !session.active || componentId.action !== "undo") {
            throw new ReminderError("Deleted reminder unavailable");
        }

        return this.ids.map(id => ({ id }));
    }

    async retire() {
        try {
            await this.destroy();
        } catch (err) {
            getLogger().debug("Could not retire reminder undo:", err);
        }
    }

    static async _refresh(user, ids) {
        const sessions = [...getClient().interactionHandler.sessionsFor(user)].filter(
            session => session.view instanceof ReminderUndoPrompt
        );

        const manager = getClient().reminderManager,
            limit = manager.restoreLimit;

        if (Util.empty(sessions) && (Util.empty(ids) || ids.length > limit)) {
            return new Set();
        }

        const entries = limit > 0 ? await manager.listDeleted(user) : [],
            now = Date.now();

        const available = new Set();

        for (const entry of entries) {
            if (ReminderSchedule.recovery(entry.reminder, now).nextAt !== null) {
                available.add(entry.id);
            }
        }

        for (const session of sessions) {
            if (!session.view.ids.every(id => available.has(id))) {
                await session.view.retire();
            }
        }

        return available;
    }
}

export default ReminderUndoPrompt;
