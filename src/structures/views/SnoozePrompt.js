import { ActionRowBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ContentComponent from "../components/ContentComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient } from "../../LevertClient.js";

import { fmt, code, configEmoji } from "../text/format.js";

import Util from "../../util/Util.js";
import IntervalUtil from "../../util/date/IntervalUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

class SnoozePrompt extends InteractiveView {
    static customIdPrefix = "snooze";
    static customAction = "custom";
    static skipAction = "skip";
    static modalAction = "modal";
    static durationField = "duration";

    static presets = new Map([
        ["5m", 5 * Util.durationMillis.minute],
        ["15m", 15 * Util.durationMillis.minute],
        ["1h", Util.durationMillis.hour]
    ]);

    constructor(reminder, user, options) {
        options = ObjectUtil.guaranteeObject(options);

        super({
            interactionMode: InteractionModes.authorOnly,
            ...options
        });

        this.reminder = reminder;
        this.at = options.at ?? reminder.nextAt;
        this.user = user;
    }

    async send(ctx, content) {
        const body = new ContentComponent(content);
        return await this.publish(ctx, () => new ReplyView([body, this._renderRow()]), { recipient: this.user });
    }

    async handleInteraction(ctx) {
        const interactionContext = ctx.interactionContext,
            { componentId, interaction } = interactionContext;

        const action = componentId.action,
            isModal = interaction.isModalSubmit();

        let duration;

        if (isModal) {
            if (action !== SnoozePrompt.modalAction) {
                return false;
            }

            const input = interaction.fields.getTextInputValue(SnoozePrompt.durationField);
            duration = IntervalUtil.parse(input);

            if (duration === null) {
                await ctx.reply(fmt`${configEmoji("warn")} Invalid duration: ${code(input)}.`, { ephemeral: true });
                return true;
            }
        } else if (action === SnoozePrompt.customAction) {
            await ctx.showModal(this._createModal());
            return true;
        } else if (action === SnoozePrompt.skipAction) {
            return await this._runAction(ctx, () => this._skip(ctx));
        } else if (SnoozePrompt.presets.has(action)) {
            duration = SnoozePrompt.presets.get(action);
        } else {
            return false;
        }

        return await this._runAction(ctx, () => this._snooze(ctx, duration));
    }

    _renderRow() {
        const buttons = Array.from(
            SnoozePrompt.presets.keys(),
            duration => new ButtonComponent({ id: this.buildCustomId(duration), label: duration })
        );

        buttons.push(
            new ButtonComponent({
                id: this.buildCustomId(SnoozePrompt.customAction),
                label: "Custom",
                style: ButtonStyle.Primary
            })
        );

        if (this.reminder.isRecurring) {
            buttons.push(
                new ButtonComponent({
                    id: this.buildCustomId(SnoozePrompt.skipAction),
                    label: "Skip next",
                    style: ButtonStyle.Secondary
                })
            );
        }

        return new ControlRowComponent(buttons);
    }

    _createModal() {
        const input = new TextInputBuilder()
            .setCustomId(SnoozePrompt.durationField)
            .setLabel("Snooze duration (e.g. 10m, 2h, 1d)")
            .setStyle(TextInputStyle.Short)
            .setPlaceholder("e.g. 10m, 2h, 1d")
            .setRequired(true);

        return new ModalBuilder()
            .setCustomId(this.buildCustomId(SnoozePrompt.modalAction))
            .setTitle("Snooze Reminder")
            .addComponents(new ActionRowBuilder().addComponents(input));
    }

    async _runAction(ctx, cb) {
        const interactionContext = ctx.interactionContext;

        return await ctx.runInteractionCommand(() =>
            interactionContext.runAction(cb, () => ctx.deferReply({ ephemeral: true }))
        );
    }

    async _applyDeliveryAction(ctx, cb, formatReply) {
        const user = ctx.interactionContext.user,
            delivery = {
                reminder: this.reminder,
                at: this.at,
                messageId: this.session.message.id,
                sessionId: this.session.id
            };

        let result;

        try {
            result = await cb(user.id, delivery);
        } catch (err) {
            if (err.name !== "ReminderError") {
                throw err;
            }

            await ctx.reply(fmt`${configEmoji("warn")} ${err.message}.`, { ephemeral: true });
            return true;
        }

        await this.destroy(true);
        await ctx.reply(formatReply(result), { ephemeral: true });

        return true;
    }

    async _snooze(ctx, duration) {
        return await this._applyDeliveryAction(
            ctx,
            (userId, delivery) => getClient().reminderManager.snooze(userId, delivery, duration),
            ReminderCommandUtil.formatSnoozeReply
        );
    }

    async _skip(ctx) {
        return await this._applyDeliveryAction(
            ctx,
            (userId, delivery) => getClient().reminderManager.skip(userId, delivery),
            ReminderCommandUtil.formatSkipReply
        );
    }
}

export default SnoozePrompt;
