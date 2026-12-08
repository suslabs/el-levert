import ButtonComponent from "./ButtonComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import ComponentSession from "../interaction/ComponentSession.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

class Picker {
    static customIdPrefix = "pick";

    static rowSize = ControlRowComponent.maxButtons;
    static maxOptions = ControlRowComponent.maxRows * Picker.rowSize;

    constructor(onPick, options) {
        options = ObjectUtil.guaranteeObject(options);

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
            const id = ComponentSession.createCustomId(Picker.customIdPrefix, "select", session.id, {
                index: i,
                revision
            });
            nextChoices.set(id, item);

            return new ButtonComponent({ id, label: String(this._label(item, i)) });
        });

        const rows = [];

        for (let i = 0; i < buttons.length; i += Picker.rowSize) {
            rows.push(new ControlRowComponent(buttons.slice(i, i + Picker.rowSize)));
        }

        const activate = () => {
            this.choices = nextChoices;
        };

        return { rows, activate };
    }

    clearChoices() {
        this.choices.clear();
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (componentId.prefix !== Picker.customIdPrefix) {
            return false;
        }

        const id = interaction.customId;

        if (!this.choices.has(id)) {
            await ctx.deferUpdate();
            return false;
        }

        await this.onPick(ctx, this.choices.get(id));
        return true;
    }

    _label(item, i) {
        if (typeof this.getLabel !== "function") {
            return i + 1;
        }

        return this.getLabel(item, i);
    }
}

export default Picker;
