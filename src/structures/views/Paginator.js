import { ActionRowBuilder, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";
import ComponentSession from "../interaction/ComponentSession.js";

import CommandReaderKinds from "../../parsers/command/reader/CommandReaderKinds.js";

import { getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";
import CaseUtil from "../../util/misc/CaseUtil.js";

import UtilError from "../../errors/UtilError.js";

class Paginator extends InteractiveView {
    static customIdPrefix = "page";
    static defaultLimit = 10;

    static getArguments(options) {
        options = ObjectUtil.guaranteeObject(options);

        const defaultLimit = options.defaultLimit ?? Paginator.defaultLimit,
            pageName = options.pageName ?? "page",
            limitName = options.limitName ?? "limit",
            allName = options.allName ?? "all";

        return [
            Paginator._makeArg(pageName, {
                shorthand: "p",
                aliases: ["p"],
                type: "integer"
            }),
            Paginator._makeArg(limitName, {
                shorthand: "l",
                aliases: ["l"],
                type: "integer",
                defaultValue: defaultLimit
            }),
            Paginator._makeArg(allName, {
                shorthand: "a",
                aliases: ["a"],
                type: "boolean"
            })
        ];
    }

    static getOptions(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        const pageName = options.pageName ?? "page",
            limitName = options.limitName ?? "limit",
            allName = options.allName ?? "all",
            defaultLimit = options.defaultLimit ?? Paginator.defaultLimit,
            maxLimit = options.maxLimit ?? 50;

        const { results } = ctx.parseArgs();

        const all = options.all ?? results.get(allName)?.value ?? false;

        const rawLimit = options.limit ?? results.get(limitName)?.value ?? defaultLimit,
            limit = Util.clamp(Number.isSafeInteger(rawLimit) ? rawLimit : defaultLimit, 1, maxLimit);

        const rawPage = options.page ?? results.get(pageName)?.value ?? 1,
            page = Util.clamp(
                Number.isSafeInteger(rawPage) ? rawPage : 1,
                1,
                Math.floor(Number.MAX_SAFE_INTEGER / limit)
            ),
            offset = (page - 1) * limit;

        return { page, limit, offset, all };
    }

    static async fetchPageData(spec, request, ctx) {
        if (Array.isArray(spec.items)) {
            const { offset, limit } = request;
            return {
                items: spec.items.slice(offset, offset + limit),
                totalCount: spec.items.length
            };
        }

        if (typeof spec.fetch !== "function") {
            throw new UtilError("Pagination requires static items or a fetcher.");
        }

        const result = await spec.fetch(request, ctx);
        Paginator._validateResult(result);
        return result;
    }

    static async renderPage(ctx, spec, items, info) {
        const render = spec.render;

        if (typeof render !== "function") {
            throw new UtilError("Pagination requires a page renderer.");
        }

        const rendered = await render(items, info, ctx);
        return await Paginator._handleRenderOverflow(rendered, items, spec, ctx);
    }

    static async dumpAll(ctx, spec) {
        spec = ObjectUtil.guaranteeObject(spec);

        const { items } = await Paginator.fetchPageData(spec, { page: 1, limit: Infinity, offset: 0, all: true }, ctx);

        if (Util.empty(items)) {
            return spec.emptyMessage ?? `${getEmoji("info")} Found no results.`;
        }

        if (typeof spec.formatDump !== "function") {
            return `${getEmoji("info")} Found ${items.length} results.`;
        }

        const header = spec.dumpHeader ?? spec.header ?? `${getEmoji("info")} Full export:`;

        let dump = await spec.formatDump(items, true, ctx);

        if (typeof dump !== "string") {
            return dump;
        }

        const embedLimits = ctx.handler?.renderer.getLimits().embed ?? [DiscordUtil.embedCharLimit],
            isOversized = Util.overSizeLimits(dump, ...embedLimits);

        if (!isOversized) {
            return {
                content: header,
                embeds: [new EmbedBuilder().setDescription(dump)]
            };
        }

        dump = await spec.formatDump(items, false, ctx);
        const filename = spec.filename ?? "dump.txt";

        return {
            content: header,
            ...DiscordUtil.getFileAttach(dump, filename)
        };
    }

    static createPaginationRow(sessionId, page, totalPages, disabled = false) {
        const atStart = page <= 1 || totalPages <= 1 || disabled,
            atEnd = page >= totalPages || totalPages <= 1 || disabled,
            jumpDisabled = totalPages <= 1 || disabled;

        const buttons = [
            ["first", { emoji: "⏮️", disabled: atStart }],
            ["prev", { emoji: "◀️", disabled: atStart }],
            ["jump", { label: `${page} / ${totalPages}`, disabled: jumpDisabled }],
            ["next", { emoji: "▶️", disabled: atEnd }],
            ["last", { emoji: "⏭️", disabled: atEnd }]
        ];

        return new ControlRowComponent(
            buttons.map(([action, options]) => {
                const id = ComponentSession.createCustomId(Paginator.customIdPrefix, action, sessionId);
                return new ButtonComponent({ id, ...options });
            })
        );
    }

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);

        super({ ...spec, prefix: Paginator.customIdPrefix });

        if (Array.isArray(spec.items) === (typeof spec.fetch === "function")) {
            throw new UtilError("Pagination requires exactly one source of items.");
        } else if (typeof spec.render !== "function") {
            throw new UtilError("Pagination requires a page renderer.");
        }

        if (spec.initialData != null) {
            Paginator._validateResult(spec.initialData);
        }

        this.spec = spec;
        this.page = spec.page ?? 1;
        this.pageSize = spec.limit ?? spec.defaultLimit ?? Paginator.defaultLimit;
        this.totalPages = 1;
        this.totalCount = 0;
        this.window = spec.window ?? null;
    }

    async send(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        const pageOptions = options.pageOptions ?? Paginator.getOptions(ctx, this.spec);

        if (pageOptions.all) {
            return await Paginator.dumpAll(ctx, this.spec);
        }

        const { page, limit, offset } = pageOptions;
        const frame = await this._loadPage(ctx, page, limit, offset, this.spec.initialData);

        if (Util.empty(frame.items) || (frame.info.totalPages <= 1 && !this._hasExtraControls())) {
            this._commitPage(frame);
            return ctx.isInteraction ? await ctx.reply(frame.body, options.replyOptions) : frame.body;
        }

        let prepared;
        const sent = await this.publish(
            ctx,
            () => {
                prepared = this._prepareControls(frame);
                return ReplyView.compose(frame.body, ...prepared.rows);
            },
            options
        );

        if (sent != null) {
            this._commitPage(frame, prepared.activate);
        }

        return sent;
    }

    async refresh(ctx) {
        return await this._updatePage(ctx, this.page);
    }

    async handleInteraction(ctx) {
        const { componentId, interaction, canUpdateView } = ctx.interactionContext;

        if (!Util.empty(componentId.args)) {
            return false;
        }

        const { action } = componentId;

        if (action === "jump" && !interaction.isModalSubmit()) {
            await ctx.showModal(this._createJumpModal());
            return true;
        }

        const targetPage = Paginator._resolveInteractionTargetPage(interaction, action, this.page, this.totalPages);

        if (targetPage === null) {
            return false;
        } else if (targetPage === this.page && canUpdateView) {
            await ctx.deferUpdate();
            return true;
        } else if (!canUpdateView) {
            await this.fork(ctx, { page: targetPage });
            return true;
        }

        return await this._updatePage(ctx, targetPage);
    }

    static _makeArg(name, options) {
        options = ObjectUtil.guaranteeObject(options);

        const kebab = CaseUtil.toKebabCase(name),
            aliases = ArrayUtil.unique([...(options.aliases ?? []), ...(kebab === name ? [] : [kebab])]);

        return Object.freeze({
            name,
            kind: CommandReaderKinds.option,
            ...options,
            ...(Util.empty(aliases) ? {} : { aliases })
        });
    }

    static _validateResult(result) {
        if (
            result == null ||
            !Array.isArray(result.items) ||
            !Number.isSafeInteger(result.totalCount) ||
            result.totalCount < result.items.length
        ) {
            throw new UtilError("Invalid pagination result.");
        }
    }

    static async _handleRenderOverflow(rendered, items, spec, ctx) {
        if (!TypeTester.isObject(rendered)) {
            return rendered;
        }

        const embeds = rendered.embeds;

        if (Util.empty(embeds) || typeof spec.formatDump !== "function") {
            return rendered;
        }

        const embedLimits = ctx.handler?.renderer.getLimits().embed ?? [DiscordUtil.embedCharLimit],
            isOversized = embeds.some(embed => DiscordUtil.embedOverSizeLimit(embed, ...embedLimits));

        if (!isOversized) {
            return rendered;
        }

        const dump = await spec.formatDump(items, false, ctx),
            filename = spec.filename ?? "page.txt";

        const header = rendered.content ?? spec.dumpHeader ?? spec.header ?? `${getEmoji("info")} Results:`;

        return {
            content: header,
            ...DiscordUtil.getFileAttach(dump, filename)
        };
    }

    static _resolveTargetPage(action, currentPage, totalPages) {
        switch (action) {
            case "first":
                return 1;
            case "prev":
                return Math.max(1, currentPage - 1);
            case "next":
                return Math.min(totalPages, currentPage + 1);
            case "last":
                return totalPages;
            default:
                return null;
        }
    }

    static _resolveInteractionTargetPage(interaction, action, currentPage, totalPages) {
        if (interaction.isModalSubmit()) {
            if (action !== "modal") {
                return null;
            }

            const pageStr = interaction.fields.getTextInputValue("page_number").trim(),
                parsedPage = Util.parseInt(pageStr);

            if (Number.isNaN(parsedPage)) {
                return null;
            }

            return Util.clamp(parsedPage, 1, totalPages);
        }

        return Paginator._resolveTargetPage(action, currentPage, totalPages);
    }

    _hasExtraControls() {
        return typeof this._prepareExtraControls === "function";
    }

    _prepareControls(frame) {
        const { items, info } = frame;
        const extra = this._hasExtraControls() ? this._prepareExtraControls(items) : null;
        const rows = extra?.rows ?? [];

        if (info.totalPages > 1 && !Util.empty(items)) {
            rows.push(Paginator.createPaginationRow(this.session.id, info.page, info.totalPages));
        }

        return { rows, activate: extra?.activate ?? null };
    }

    _createJumpModal() {
        const pageInput = new TextInputBuilder()
            .setCustomId("page_number")
            .setLabel(`Page Number (1-${this.totalPages})`)
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(`Enter page number (1-${this.totalPages})`)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(String(this.totalPages).length);

        return new ModalBuilder()
            .setCustomId(this.buildCustomId("modal"))
            .setTitle("Jump to Page")
            .addComponents(new ActionRowBuilder().addComponents(pageInput));
    }

    _cloneView({ page = this.page }) {
        return new this.constructor({
            ...this.spec,
            initialData: null,
            page,
            limit: this.pageSize,
            window: this.window
        });
    }

    async _loadPage(ctx, page, limit, offset = (page - 1) * limit, initial = null) {
        let data =
            initial?.page === page
                ? initial
                : await Paginator.fetchPageData(this.spec, { page, limit, offset, window: this.window }, ctx);

        let totalPages = Math.max(1, Math.ceil(data.totalCount / limit));

        while (data.totalCount > 0 && page > totalPages) {
            page = totalPages;
            offset = (page - 1) * limit;
            data = await Paginator.fetchPageData(this.spec, { page, limit, offset, window: this.window }, ctx);
            totalPages = Math.max(1, Math.ceil(data.totalCount / limit));
        }

        const { items, totalCount, window } = data;
        const info = { page: Math.min(page, totalPages), limit, pageSize: limit, totalPages, totalCount };

        const body = Util.empty(items)
            ? (this.spec.emptyMessage ?? `${getEmoji("info")} Found no results.`)
            : await Paginator.renderPage(ctx, this.spec, items, info);

        return { body, items, info, window };
    }

    _commitPage(frame, activate) {
        const { page, limit, totalPages, totalCount } = frame.info;
        this.page = page;
        this.pageSize = limit;
        this.totalCount = totalCount;
        this.totalPages = totalPages;
        this.window = frame.window ?? this.window;
        activate?.();
    }

    async _updatePage(ctx, targetPage) {
        const frame = await this._loadPage(ctx, targetPage, this.pageSize);
        const { rows, activate } = this._prepareControls(frame);

        await this.update(ctx, frame.body, ...rows);
        this._commitPage(frame, activate);
        return true;
    }
}

export default Paginator;
