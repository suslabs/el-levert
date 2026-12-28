import { ButtonStyle } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getLogger } from "../../LevertClient.js";

import { fmt, configEmoji } from "../text/format.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class ConfirmationPrompt extends InteractiveView {
    static customIdPrefix = "confirm";
    static skipArg = { name: "skip", kind: "flag" };

    static fromContext(ctx) {
        const view = ctx.interactionContext?.session.view;
        return view instanceof ConfirmationPrompt ? view : null;
    }

    constructor(command, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        super({ interactionMode: InteractionModes.authorOnly });

        this._command = command;
        this._data = data;

        this._args = options.args ?? "";
        this._label = options.label ?? "Confirm";
    }

    send(ctx, body) {
        return this.publish(ctx, () => {
            const row = new ControlRowComponent([
                new ButtonComponent({
                    id: this.buildCustomId("confirm"),
                    label: this._label,
                    style: ButtonStyle.Danger
                }),
                new ButtonComponent({ id: this.buildCustomId("cancel"), label: "Cancel" })
            ]);

            return ReplyView.compose(body, row);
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
                    await ctx.update(fmt`${configEmoji("info")} Cancelled.`);
                    return true;
                case "confirm":
                    return await interaction.executeCommand(this._command.getName(false, " ", false), this._args);
                default:
                    return false;
            }
        });
    }

    async confirm(ctx, command) {
        const { session, componentId } = ctx.interactionContext;

        if (command !== this._command || !session.active || componentId.action !== "confirm") {
            return null;
        }

        this.closeSession();

        try {
            await session.edit({ components: [] }, { clear: false });
        } catch (err) {
            getLogger().debug("Could not clear confirmation controls:", err);
        }

        return this._data;
    }
}

export default ConfirmationPrompt;
