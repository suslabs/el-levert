import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import AttachmentComponent from "./AttachmentComponent.js";
import ButtonComponent from "./ButtonComponent.js";
import ContentComponent from "./ContentComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import Picker from "./Picker.js";
import ReplyView from "../views/ReplyView.js";
import ComponentSession from "../interaction/ComponentSession.js";

import CommandReaderKinds from "../../parsers/command/reader/CommandReaderKinds.js";

import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../text/format.js";
import FormattedText from "../text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import CaseUtil from "../../util/misc/CaseUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

import UtilError from "../../errors/UtilError.js";

class Paginator {
    static customIdPrefix = "page";
    static defaultLimit = 10;
    static pickerLimit = Picker.maxOptions - Picker.rowSize;

    static getArguments(options) {
        options = ObjectUtil.guaranteeObject(options);

        const pageName = options.pageName ?? "page",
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
                type: "integer"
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
            allName = options.allName ?? "all";

        const defaultLimit = options.defaultLimit ?? Paginator.defaultLimit,
            maxLimit = options.maxLimit ?? 50;

        const all = options.all ?? Paginator._readOption(ctx, allName) ?? false;

        const rawLimit = options.limit ?? Paginator._readOption(ctx, limitName) ?? defaultLimit,
            limit = Util.clamp(Number.isSafeInteger(rawLimit) ? rawLimit : defaultLimit, 1, maxLimit);

        const rawPage = options.page ?? Paginator._readOption(ctx, pageName) ?? 1,
            page = Util.clamp(
                Number.isSafeInteger(rawPage) ? rawPage : 1,
                1,
                Math.floor(Number.MAX_SAFE_INTEGER / limit)
            ),
            offset = (page - 1) * limit;

        return { page, limit, offset, all };
    }

    static create(spec, onPick = null) {
        if (onPick === null) {
            return new Paginator(spec);
        }

        let maxLimit = spec.maxLimit;

        let picker;

        if (typeof spec.createPicker === "function") {
            picker = spec.createPicker(onPick);
        } else {
            picker = new Picker(onPick, { getLabel: spec.getLabel });
            maxLimit = Math.min(maxLimit ?? Paginator.pickerLimit, Paginator.pickerLimit);
        }

        return new Paginator({ ...spec, maxLimit }, picker);
    }

    static initialPage(items, options) {
        const totalCount = items.length,
            limit = options.limit,
            page = Math.min(options.page, Math.max(1, Math.ceil(totalCount / limit))),
            offset = (page - 1) * limit;

        const initialData = { page, items: items.slice(offset, offset + limit), totalCount };
        return { pageOptions: { ...options, page, offset }, initialData };
    }

    static async fetchPageData(spec, request, ctx) {
        if (Array.isArray(spec.items)) {
            const { offset, limit } = request;
            return {
                items: spec.items.slice(offset, offset + limit),
                totalCount: spec.items.length
            };
        }

        FunctionUtil.requireFunction(spec.fetch, UtilError, "Pagination requires static items or a fetcher.");

        const result = await spec.fetch(request, ctx);
        Paginator._validateResult(result);
        return result;
    }

    static async renderPage(ctx, spec, items, info) {
        const render = Paginator._requireRenderer(spec);

        const rendered = await render(items, info, ctx);
        return await Paginator._exportIfOversized(rendered, items, spec, ctx);
    }

    static async dumpAll(ctx, spec) {
        spec = ObjectUtil.guaranteeObject(spec);

        const result = await Paginator.fetchPageData(spec, { page: 1, limit: Infinity, offset: 0, all: true }, ctx),
            items = result.items;

        if (Util.empty(items)) {
            return spec.emptyMessage ?? fmt`${configEmoji("info")} Found no results.`;
        }

        if (typeof spec.formatDump !== "function") {
            return fmt`${configEmoji("info")} Found ${items.length} results.`;
        }

        const dump = await spec.formatDump(items, ctx);

        if (typeof dump !== "string" && !(dump instanceof FormattedText)) {
            return dump;
        }

        const header = spec.dumpHeader ?? spec.header ?? fmt`${configEmoji("info")} Full export:`;

        const view = ReplyView.withEmbed(header, { description: dump }),
            inspected = getClient().replyDelivery.renderer.inspectEmbeds(view);

        if (!inspected.oversized) {
            return inspected.view;
        }

        return Paginator._createDumpFile(header, dump, spec.filename ?? "dump.txt");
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

    constructor(spec, picker = null) {
        spec = ObjectUtil.guaranteeObject(spec);

        if (Array.isArray(spec.items) === (typeof spec.fetch === "function")) {
            throw new UtilError("Pagination requires exactly one source of items.");
        }

        Paginator._requireRenderer(spec);

        if (spec.initialData != null) {
            Paginator._validateResult(spec.initialData);
        }

        this.spec = spec;
        this.picker = picker;

        this.page = spec.page ?? 1;
        this.pageSize = spec.limit ?? spec.defaultLimit ?? Paginator.defaultLimit;
        this.window = spec.window ?? null;

        this.totalPages = 1;
        this.totalCount = 0;
    }

    async send(view, ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        const pageOptions = options.pageOptions ?? Paginator.getOptions(ctx, this.spec);

        if (pageOptions.all) {
            return await Paginator.dumpAll(ctx, this.spec);
        }

        const { page, limit, offset } = pageOptions,
            frame = await this._loadPage(ctx, page, limit, offset, this.spec.initialData);

        if (Util.empty(frame.items) || (frame.info.totalPages <= 1 && this.picker === null)) {
            this._commitPage(frame);
            return ctx.isInteraction ? await ctx.reply(frame.body, options.replyOptions) : frame.body;
        }

        let prepared;

        const sent = await view.publish(
            ctx,
            () => {
                prepared = this._prepareControls(view.session, frame);
                return ReplyView.compose(frame.body, ...prepared.rows);
            },
            options
        );

        if (sent != null) {
            this._commitPage(frame, prepared.activate);
        }

        return sent;
    }

    async refresh(view, ctx) {
        return await ctx.interactionContext.runAction(() => this._updatePage(view, ctx, this.page));
    }

    async handleInteraction(view, ctx) {
        const interactionContext = ctx.interactionContext,
            { componentId, interaction } = interactionContext;

        const action = componentId.action;

        if (action === "jump" && !interaction.isModalSubmit()) {
            await ctx.showModal(this._createJumpModal(view.session));
            return true;
        }

        return await interactionContext.runAction(() => this._navigate(view, ctx, action));
    }

    forkSpec(page = this.page) {
        return { ...this.spec, initialData: null, page, limit: this.pageSize, window: this.window };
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

    static _readOption(ctx, name) {
        return ctx.command?.parser?.hasArgument(name) ? ctx.arg(name) : undefined;
    }

    static _requireRenderer(spec) {
        return FunctionUtil.requireFunction(spec.render, UtilError, "Pagination requires a page renderer.");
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

    static _createDumpFile(header, dump, filename) {
        const text = FormattedText.materialize(dump, false),
            file = AttachmentComponent.fromText(text, filename);

        return new ReplyView([new ContentComponent(header), file]);
    }

    static async _exportIfOversized(rendered, items, spec, ctx) {
        if (typeof spec.formatDump !== "function") {
            return rendered;
        }

        const { view, payload, oversized } = getClient().replyDelivery.renderer.inspectEmbeds(rendered);

        if (!oversized) {
            return view;
        }

        const header = payload.content ?? spec.dumpHeader ?? spec.header ?? fmt`${configEmoji("info")} Results:`;

        const dump = await spec.formatDump(items, ctx);
        return Paginator._createDumpFile(header, dump, spec.filename ?? "page.txt");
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

    _prepareControls(session, frame) {
        const { items, info } = frame;

        const { rows, activate } = this.picker?.prepareRows(session, items) ?? { rows: [], activate: null };

        if (info.totalPages > 1 && !Util.empty(items)) {
            rows.push(Paginator.createPaginationRow(session.id, info.page, info.totalPages));
        }

        return { rows, activate };
    }

    _createJumpModal(session) {
        const pageInput = new TextInputBuilder()
            .setCustomId("page_number")
            .setLabel(`Page Number (1-${this.totalPages})`)
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(`Enter page number (1-${this.totalPages})`)
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(String(this.totalPages).length);

        const id = ComponentSession.createCustomId(Paginator.customIdPrefix, "modal", session.id);
        return new ModalBuilder()
            .setCustomId(id)
            .setTitle("Jump to Page")
            .addComponents(new ActionRowBuilder().addComponents(pageInput));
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

        const { items, totalCount, window } = data,
            info = { page: Math.min(page, totalPages), limit, pageSize: limit, totalPages, totalCount };

        const body = Util.empty(items)
            ? (this.spec.emptyMessage ?? fmt`${configEmoji("info")} Found no results.`)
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

        FunctionUtil.call(activate);
    }

    async _updatePage(view, ctx, targetPage) {
        const frame = await this._loadPage(ctx, targetPage, this.pageSize),
            { rows, activate } = this._prepareControls(view.session, frame);

        await view.update(ctx, frame.body, ...rows);
        this._commitPage(frame, activate);
        return true;
    }

    async _navigate(view, ctx, action) {
        const { interaction, canUpdateView } = ctx.interactionContext,
            targetPage = Paginator._resolveInteractionTargetPage(interaction, action, this.page, this.totalPages);

        if (targetPage === null) {
            return false;
        } else if (targetPage === this.page && canUpdateView) {
            await ctx.deferUpdate();
            return true;
        } else if (!canUpdateView) {
            await view.fork(ctx, { page: targetPage });
            return true;
        }

        return await this._updatePage(view, ctx, targetPage);
    }
}

export default Paginator;
