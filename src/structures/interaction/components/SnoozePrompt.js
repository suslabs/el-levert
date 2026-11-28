import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} from "discord.js";

import InteractionComponent from "./InteractionComponent.js";

import InteractionModes from "../InteractionModes.js";

import { getClient, getEmoji } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import IntervalUtil from "../../../util/date/IntervalUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class SnoozePrompt extends InteractionComponent {
    static customIdPrefix = "snooze";
    static customAction = "custom";
    static modalAction = "modal";
    static durationField = "duration";

    static presets = new Map([
        ["5m", (5 * Util.durationSeconds.minute) / Util.durationSeconds.milli],
        ["15m", (15 * Util.durationSeconds.minute) / Util.durationSeconds.milli],
        ["1h", Util.durationSeconds.hour / Util.durationSeconds.milli]
    ]);

    constructor(reminder, user, options) {
        options = ObjectUtil.guaranteeObject(options);
        super({
            interactionMode: InteractionModes.authorOnly,
            ...options
        });

        this.reminder = reminder;
        this.user = user;
    }

    renderRow() {
        const buttons = Array.from(SnoozePrompt.presets.keys(), duration =>
            this._createButton(duration, duration, ButtonStyle.Secondary)
        );

        const custom = this._createButton(SnoozePrompt.customAction, "Custom", ButtonStyle.Primary);
        return new ActionRowBuilder().addComponents(...buttons, custom);
    }

    async send(ctx, content) {
        const session = this.createSession(ctx);

        try {
            const msg = await this.user.send({
                content,
                components: [this.renderRow()]
            });

            session.setMessage(msg);
            return msg;
        } catch (err) {
            getClient().interactionHandler.unregisterSession(session.id);

            if (this.session === session) {
                this.session = null;
            }

            throw err;
        }
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (componentId.prefix !== this.prefix) {
            return false;
        }

        const { action } = componentId,
            isModal = interaction.isModalSubmit();

        if (action === SnoozePrompt.customAction && !isModal) {
            await ctx.showModal(this._createModal());
            return true;
        }

        let duration;

        if (action === SnoozePrompt.modalAction && isModal) {
            const input = interaction.fields.getTextInputValue(SnoozePrompt.durationField);
            duration = IntervalUtil.parse(input);

            if (duration === null) {
                await ctx.reply(`${getEmoji("warn")} Invalid duration: \`${input}\`.`, { ephemeral: true });
                return true;
            }
        } else if (!isModal && SnoozePrompt.presets.has(action)) {
            duration = SnoozePrompt.presets.get(action);
        } else {
            return false;
        }

        const snoozed = await getClient().reminderManager.snooze(interaction.user.id, this.reminder, duration);
        await this.destroy(true);

        const content = `${getEmoji("info")} Reminder snoozed until ${snoozed.format(false)}.`;
        await ctx.reply(content, { ephemeral: true });

        return true;
    }

    _createButton(action, label, style) {
        return new ButtonBuilder().setCustomId(this.buildCustomId(action)).setLabel(label).setStyle(style);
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
}

export default SnoozePrompt;
