import { ButtonStyle } from "discord.js";

import ButtonComponent from "./ButtonComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import ComponentSession from "../interaction/ComponentSession.js";

import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class CancelControl {
    static customIdPrefix = "cancel";
    static cancelAction = "stop";

    constructor(onCancel, options) {
        FunctionUtil.requireFunction(onCancel, HandlerError, "A cancel control requires a cancel handler");

        options = ObjectUtil.guaranteeObject(options);

        const label = options.label ?? "Cancel",
            style = options.style ?? ButtonStyle.Danger,
            emoji = options.emoji ?? null;

        this.onCancel = onCancel;

        this.label = label;
        this.style = style;
        this.emoji = emoji;
    }

    renderRow(session) {
        const operation = session?.operation;

        if (!operation?.canCancel) {
            return null;
        }

        const id = ComponentSession.createCustomId(
            CancelControl.customIdPrefix,
            CancelControl.cancelAction,
            session.id,
            { scope: operation.id }
        );

        const button = new ButtonComponent({
            id,
            label: this.label,
            style: this.style,
            emoji: this.emoji
        });

        return new ControlRowComponent([button]);
    }

    renderRows(session) {
        const row = this.renderRow(session);
        return row === null ? [] : [row];
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (
            interaction.isModalSubmit() ||
            componentId.prefix !== CancelControl.customIdPrefix ||
            componentId.action !== CancelControl.cancelAction
        ) {
            return false;
        }

        return await ctx.runInteractionCancellation(() => this.onCancel(ctx));
    }
}

export default CancelControl;
