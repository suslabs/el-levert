import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

import InteractionComponent from "./InteractionComponent.js";
import ComponentSession from "../ComponentSession.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

import UtilError from "../../../errors/UtilError.js";

function labelForOption(getLabel, item, i) {
    if (typeof getLabel !== "function") {
        return i + 1;
    }

    return getLabel(item, i);
}

class Picker extends InteractionComponent {
    static customIdPrefix = "pick";

    static rowSize = 5;
    static maxOptions = 5 * Picker.rowSize;

    constructor(onPick, options) {
        options = ObjectUtil.guaranteeObject(options);
        super(options);

        this.onPick = onPick;
        this.getLabel = options.getLabel ?? null;

        this.choices = new Map();
        this._revision = 0;
    }

    prepareRows(session, items) {
        if (items.length > Picker.maxOptions) {
            throw new UtilError(`A picker supports at most ${Picker.maxOptions} options.`);
        }

        const revision = ++this._revision,
            nextChoices = new Map();

        const buttons = items.map((item, i) => {
            const id = ComponentSession.createCustomId(this.prefix, i, session.id, revision);
            nextChoices.set(id, item);

            return new ButtonBuilder()
                .setCustomId(id)
                .setLabel(String(labelForOption(this.getLabel, item, i)))
                .setStyle(ButtonStyle.Secondary);
        });

        const rows = ArrayUtil.split(buttons, (_, i) => Math.floor(i / Picker.rowSize))
            .filter(row => !Util.empty(row))
            .map(row => new ActionRowBuilder().addComponents(row));

        const activate = () => {
            this.choices = nextChoices;
        };

        return { rows, activate };
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (componentId.prefix !== this.prefix) {
            return false;
        }

        const id = interaction.customId;

        if (!this.choices.has(id)) {
            await ctx.deferUpdate();
            return true;
        }

        await this.onPick(ctx, this.choices.get(id));
        return true;
    }
}

export default Picker;
