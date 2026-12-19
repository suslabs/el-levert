import { ButtonStyle } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getLogger } from "../../LevertClient.js";

import { fmt, configEmoji } from "../text/format.js";

class ReminderRemovalPrompt extends InteractiveView {
    static customIdPrefix = "remove-reminders";

    constructor(command, ids) {
        super({ interactionMode: InteractionModes.authorOnly });

        this.command = command;
        this.ids = ids;
    }

    send(ctx, content) {
        return this.publish(ctx, () => {
            const row = new ControlRowComponent([
                new ButtonComponent({
                    id: this.buildCustomId("confirm"),
                    label: "Remove all",
                    style: ButtonStyle.Danger
                }),
                new ButtonComponent({ id: this.buildCustomId("cancel"), label: "Cancel" })
            ]);

            return ReplyView.compose({ content }, row);
        });
    }

    handleInteraction(ctx) {
        const interaction = ctx.interactionContext;

        if (interaction.interaction.isModalSubmit()) {
            return false;
        }

        return interaction.runAction(async () => {
            if (interaction.deferredUpdate) {
                return true;
            }

            switch (interaction.componentId.action) {
                case "cancel":
                    this.closeSession();
                    await ctx.update(ReplyView.clear({ content: fmt`${configEmoji("info")} Removal cancelled.` }));
                    return true;
                case "confirm":
                    return await interaction.executeCommand("reminder", "remove_all");
                default:
                    return false;
            }
        });
    }

    confirm(ctx, command) {
        const { session, componentId, isViewOwner } = ctx.interactionContext;

        if (
            !isViewOwner ||
            !session.active ||
            session !== this.session ||
            command !== this.command ||
            componentId.action !== "confirm" ||
            getClient().interactionHandler.getSession(session.id) !== session
        ) {
            return null;
        }

        this.closeSession();
        return this.ids;
    }

    async clearControls(session) {
        try {
            await session.edit({ components: [] });
        } catch (err) {
            getLogger().debug("Could not clear reminder removal controls:", err);
        }
    }
}

export default ReminderRemovalPrompt;
