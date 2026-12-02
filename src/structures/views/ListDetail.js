import { ButtonStyle } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";
import Paginator from "../components/Paginator.js";
import Picker from "../components/Picker.js";
import ComponentSession from "../interaction/ComponentSession.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";

class ListDetail extends InteractiveView {
    static customIdPrefix = "list";
    static backAction = "back";
    static defaultBackLabel = "Back";
    static maxLimit = Picker.maxOptions - Picker.rowSize;
    static routePrefixes = new Set([ListDetail.customIdPrefix, Paginator.customIdPrefix, Picker.customIdPrefix]);

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);
        super(spec);

        this.renderItem = spec.renderItem;
        this.backLabel = spec.backLabel ?? ListDetail.defaultBackLabel;
        this.detail = null;

        this.picker = new Picker((ctx, item) => this.showItem(ctx, item), { getLabel: spec.getLabel });

        const maxLimit = Math.min(spec.maxLimit ?? ListDetail.maxLimit, ListDetail.maxLimit);
        this.paginator = new Paginator({ ...spec, maxLimit }, this.picker);
    }

    async send(ctx, options) {
        if (this.detail === null) {
            return await this.paginator.send(this, ctx, options);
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
        const componentId = ctx.interactionContext.componentId;

        switch (componentId.prefix) {
            case Picker.customIdPrefix:
                return await ctx.interactionContext.runAction(() => this.picker.handleInteraction(ctx));
            case ListDetail.customIdPrefix:
                if (componentId.action === ListDetail.backAction && Util.empty(componentId.args)) {
                    return await this.paginator.refresh(this, ctx);
                }

                return false;
            case Paginator.customIdPrefix:
                return await this.paginator.handleInteraction(this, ctx);
            default:
                return false;
        }
    }

    _cloneView({ page, item }) {
        const clone = new ListDetail(this.paginator.forkSpec(page));
        clone.detail = item ?? null;
        return clone;
    }

    _backRow() {
        const id = ComponentSession.createCustomId(ListDetail.customIdPrefix, ListDetail.backAction, this.session.id);
        return new ControlRowComponent([
            new ButtonComponent({ id, label: this.backLabel, style: ButtonStyle.Primary })
        ]);
    }
}

export default ListDetail;
