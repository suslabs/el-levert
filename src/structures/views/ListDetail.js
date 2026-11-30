import { ButtonStyle } from "discord.js";

import Paginator from "./Paginator.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";
import Picker from "../components/Picker.js";
import ComponentSession from "../interaction/ComponentSession.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";

class ListDetail extends Paginator {
    static customIdPrefix = "list";
    static backAction = "back";
    static defaultBackLabel = "Back";
    static maxLimit = Picker.maxOptions - Picker.rowSize;
    static routePrefixes = new Set([ListDetail.customIdPrefix, Paginator.customIdPrefix, Picker.customIdPrefix]);

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);
        super({ ...spec, maxLimit: Math.min(spec.maxLimit ?? ListDetail.maxLimit, ListDetail.maxLimit) });

        this.renderItem = spec.renderItem;
        this.backLabel = spec.backLabel ?? ListDetail.defaultBackLabel;
        this.detail = null;

        this.picker = new Picker((ctx, item) => this.showItem(ctx, item), { getLabel: spec.getLabel });
    }

    async send(ctx, options) {
        if (this.detail === null) {
            return await super.send(ctx, options);
        }

        return await this.publish(
            ctx,
            async () => {
                const body = await this.renderItem(this.detail);
                return ReplyView.compose(body, this._backRow());
            },
            options
        );
    }

    async showItem(ctx, item) {
        if (!ctx.interactionContext.canUpdateView) {
            await this.fork(ctx, { item });
            return true;
        }

        let body = this.renderItem(item);
        if (TypeTester.isPromise(body)) {
            [body] = await Promise.all([body, ctx.deferUpdate()]);
        }

        await this.update(ctx, body, this._backRow());
        this.picker.clearChoices();
        return true;
    }

    async handleInteraction(ctx) {
        const { componentId } = ctx.interactionContext;

        switch (componentId.prefix) {
            case Picker.customIdPrefix:
                return await this.picker.handleInteraction(ctx);
            case ListDetail.customIdPrefix:
                if (componentId.action === ListDetail.backAction && Util.empty(componentId.args)) {
                    return await this.refresh(ctx);
                }

                return false;
            default:
                return await super.handleInteraction(ctx);
        }
    }

    _cloneView(state) {
        const clone = super._cloneView(state);
        clone.detail = state.item ?? null;
        return clone;
    }

    _prepareExtraControls(items) {
        return this.picker.prepareRows(this.session, items);
    }

    _backRow() {
        const id = ComponentSession.createCustomId(ListDetail.customIdPrefix, ListDetail.backAction, this.session.id);
        return new ControlRowComponent([
            new ButtonComponent({ id, label: this.backLabel, style: ButtonStyle.Primary })
        ]);
    }
}

export default ListDetail;
