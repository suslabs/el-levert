import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

import InteractionComponent from "./InteractionComponent.js";
import Paginator from "./Paginator.js";
import Picker from "./Picker.js";

import ObjectUtil from "../../../util/ObjectUtil.js";
import TypeTester from "../../../util/TypeTester.js";

class ListDetail extends InteractionComponent {
    static customIdPrefix = "list";
    static backAction = "back";
    static defaultBackLabel = "Back";

    static maxLimit = Picker.maxOptions - Picker.rowSize;

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);
        super(spec);

        this.renderItem = spec.renderItem;
        this.backLabel = spec.backLabel ?? ListDetail.defaultBackLabel;

        this.picker = new Picker((ctx, item) => this.showItem(ctx, this.renderItem(item)), {
            getLabel: spec.getLabel
        });

        this.paginator = new Paginator({
            maxLimit: ListDetail.maxLimit,
            ...spec,
            controls: (items, paginator) => {
                this.session = paginator.session;
                return this.picker.prepareRows(paginator.session, items);
            }
        });

        this._routes = new Map([
            [Picker.customIdPrefix, ctx => this.picker.handleInteraction(ctx)],
            [Paginator.customIdPrefix, ctx => this.paginator.handleInteraction(ctx)],
            [ListDetail.customIdPrefix, ctx => this._handleBack(ctx)]
        ]);
    }

    async send(ctx) {
        const res = await this.paginator.send(ctx, { sessionComponent: this });
        this.session = this.paginator.session;

        return res;
    }

    async showItem(ctx, payload) {
        if (TypeTester.isPromise(payload)) {
            const defer = ctx.isAuthor ? ctx.deferUpdate() : ctx.deferReply({ ephemeral: true });
            [payload] = await Promise.all([payload, defer]);
        }

        if (!ctx.isAuthor) {
            await ctx.reply(payload, { ephemeral: true });
            return true;
        }

        const button = new ButtonBuilder()
            .setCustomId(this.buildCustomId(ListDetail.backAction))
            .setLabel(this.backLabel)
            .setStyle(ButtonStyle.Primary);

        await ctx.update({
            content: "",
            embeds: [],
            files: [],
            attachments: [],
            ...payload,
            components: [new ActionRowBuilder().addComponents(button)]
        });

        return true;
    }

    async handleInteraction(ctx) {
        const handler = this._routes.get(ctx.interactionContext.componentId.prefix);

        if (typeof handler !== "function") {
            return false;
        }

        return await handler(ctx);
    }

    async _handleBack(ctx) {
        const { componentId } = ctx.interactionContext;

        if (componentId.action !== ListDetail.backAction) {
            return false;
        } else if (ctx.isAuthor) {
            return await this.paginator.refresh(ctx);
        }

        await ctx.deferUpdate();
        return true;
    }
}

export default ListDetail;
