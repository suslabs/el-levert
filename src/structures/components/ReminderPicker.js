import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import Picker from "./Picker.js";
import Paginator from "./Paginator.js";
import ButtonComponent from "./ButtonComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import ComponentSession from "../interaction/ComponentSession.js";

import Util from "../../util/Util.js";

class ReminderPicker extends Picker {
    constructor(onPick) {
        super(onPick, { getLabel: item => item.number });

        this._activeRevision = null;
    }

    prepareRows(session, items) {
        const available = items.filter(item => item.reminder !== null);

        if (available.length <= Paginator.pickerLimit) {
            const prepared = super.prepareRows(session, available);
            return {
                rows: prepared.rows,
                activate: () => {
                    prepared.activate();
                    this._activeRevision = null;
                }
            };
        }

        const revision = ++this._revision,
            id = ComponentSession.createCustomId(Picker.customIdPrefix, "number", session.id, { revision });

        const row = new ControlRowComponent([new ButtonComponent({ id, label: "Select reminder" })]),
            choices = new Map(available.map(item => [item.number, item]));

        return {
            rows: [row],
            activate: () => {
                this.choices = choices;
                this._activeRevision = revision;
            }
        };
    }

    async handleInteraction(ctx) {
        const { interaction, componentId } = ctx.interactionContext,
            action = componentId.action;

        if (componentId.prefix !== Picker.customIdPrefix) {
            return false;
        }

        if (action !== "number" && action !== "number-modal") {
            return await super.handleInteraction(ctx);
        }

        const expectedModal = action === "number-modal";

        if (interaction.isModalSubmit() !== expectedModal) {
            return false;
        }

        if (
            this._activeRevision === null ||
            componentId.params.get("revision") !== String(this._activeRevision) ||
            Util.empty(this.choices)
        ) {
            await ctx.deferUpdate();
            return false;
        }

        if (action === "number") {
            const id = ComponentSession.createCustomId(Picker.customIdPrefix, "number-modal", componentId.sessionId, {
                revision: this._activeRevision
            });

            const input = new TextInputBuilder()
                .setCustomId("number")
                .setLabel("Reminder number on this page")
                .setStyle(TextInputStyle.Short)
                .setRequired(true);

            await ctx.showModal(
                new ModalBuilder()
                    .setCustomId(id)
                    .setTitle("Select reminder")
                    .addComponents(new ActionRowBuilder().addComponents(input))
            );

            return true;
        }

        const value = interaction.fields.getTextInputValue("number").trim(),
            item = /^\d+$/.test(value) ? this.choices.get(Number(value)) : undefined;

        if (typeof item === "undefined") {
            await ctx.reply("Choose an available reminder number on this page.", { ephemeral: true });
            return true;
        }

        await this.onPick(ctx, item);
        return true;
    }
}

export default ReminderPicker;
