import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} from "discord.js";

import InteractionComponent from "./InteractionComponent.js";
import ComponentSession from "../ComponentSession.js";

import InteractionModes from "../InteractionModes.js";
import CommandReaderKinds from "../../../parsers/command/reader/CommandReaderKinds.js";

import { getEmoji } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import DiscordUtil from "../../../util/DiscordUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import TypeTester from "../../../util/TypeTester.js";
import CaseUtil from "../../../util/misc/CaseUtil.js";

import UtilError from "../../../errors/UtilError.js";

class Paginator extends InteractionComponent {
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

        const rawAll = Paginator._readArg(ctx, allName) ?? Paginator._readArg(ctx, "all"),
            commandName = ctx.commandName ?? "";

        const all =
            Boolean(rawAll) || options.all === true || commandName.endsWith("all") || commandName.endsWith("_all");

        const rawLimit =
                options.limit ?? Paginator._readArg(ctx, limitName) ?? Paginator._readArg(ctx, "limit") ?? defaultLimit,
            limit = Util.clamp(Number.isFinite(rawLimit) ? rawLimit : defaultLimit, 1, maxLimit);

        const rawPage = options.page ?? Paginator._readArg(ctx, pageName) ?? Paginator._readArg(ctx, "page") ?? 1,
            page = Math.max(1, Number.isFinite(rawPage) ? Math.trunc(rawPage) : 1),
            offset = options.offset ?? (page - 1) * limit;

        return { page, limit, offset, all };
    }

    static extractPageResult(result) {
        if (result == null) {
            return { items: [], totalCount: 0 };
        }

        const items = Array.isArray(result) ? result : (result.items ?? result.results ?? []),
            totalCount = result.totalCount ?? result.total ?? result.count ?? items.length;

        return { items, totalCount };
    }

    static async fetchPageData(spec, request, ctx) {
        const items = spec.items ?? null;

        if (items !== null) {
            const { offset, limit } = request;
            return {
                items: items.slice(offset, offset + limit),
                totalCount: items.length
            };
        }

        const fetch = spec.fetch;

        if (typeof fetch !== "function") {
            return { items: [], totalCount: 0 };
        }

        return Paginator.extractPageResult(await fetch(request, ctx));
    }

    static async renderPage(ctx, spec, items, info) {
        const render = spec.render;

        if (typeof render !== "function") {
            throw new UtilError("Pagination requires a page renderer.");
        }

        const rendered = await render(items, info, ctx);
        return await Paginator._handleRenderOverflow(rendered, items, spec, ctx);
    }

    static formatRendered(rendered) {
        if (typeof rendered === "string") {
            return { content: rendered };
        }

        return ObjectUtil.guaranteeObject(rendered);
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

        const embedLimits = ctx.handler != null ? ctx.handler.getLimits().embed : [DiscordUtil.embedCharLimit],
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

        const firstButton = Paginator._createButton(sessionId, "first", atStart).setEmoji("⏮️"),
            prevButton = Paginator._createButton(sessionId, "prev", atStart).setEmoji("◀️"),
            jumpButton = Paginator._createButton(sessionId, "jump", jumpDisabled).setLabel(`${page} / ${totalPages}`),
            nextButton = Paginator._createButton(sessionId, "next", atEnd).setEmoji("▶️"),
            lastButton = Paginator._createButton(sessionId, "last", atEnd).setEmoji("⏭️");

        return new ActionRowBuilder().addComponents(firstButton, prevButton, jumpButton, nextButton, lastButton);
    }

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);

        super({
            interactionMode: spec.interactionMode ?? InteractionModes.ephemeralOthers,
            timeout: spec.timeout ?? null,
            session: spec.session ?? null
        });

        this.spec = spec;
        this.page = spec.page ?? 1;
        this.pageSize = spec.limit ?? spec.defaultLimit ?? Paginator.defaultLimit;
        this.totalPages = 1;
        this.totalCount = 0;
        this.window = spec.window ?? null;
    }

    async send(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        const paginationOpts = Paginator.getOptions(ctx, this.spec);

        if (paginationOpts.all) {
            return await Paginator.dumpAll(ctx, this.spec);
        }

        let { page, limit, offset } = paginationOpts;

        if (Array.isArray(this.spec.items) && !Util.empty(this.spec.items)) {
            page = Util.clamp(page, 1, Math.max(1, Math.ceil(this.spec.items.length / limit)));
            offset = (page - 1) * limit;
        }

        this.pageSize = limit;

        const initial = this.spec.initialData ?? null;
        let data;

        if (initial?.page === page) {
            data = Paginator.extractPageResult(initial);
        } else {
            data = await Paginator.fetchPageData(this.spec, { page, limit, offset, paginator: this }, ctx);
        }

        let { items, totalCount } = data,
            totalPages = Math.max(1, Math.ceil(totalCount / limit));

        if (totalCount > 0 && Util.empty(items) && page > totalPages) {
            page = totalPages;
            offset = (page - 1) * limit;
            ({ items, totalCount } = await Paginator.fetchPageData(
                this.spec,
                { page, limit, offset, paginator: this },
                ctx
            ));
            totalPages = Math.max(1, Math.ceil(totalCount / limit));
        }

        page = Util.clamp(page, 1, totalPages);

        if (totalCount === 0 || Util.empty(items)) {
            const emptyMsg = this.spec.emptyMessage ?? `${getEmoji("info")} Found no results.`;

            if (ctx.isInteraction) {
                return await ctx.reply(emptyMsg, ctx.ephemeral ? { ephemeral: true } : {});
            }

            return emptyMsg;
        }

        this.page = page;
        this.totalPages = totalPages;
        this.totalCount = totalCount;

        const pageInfo = {
            page,
            limit,
            pageSize: this.pageSize,
            totalPages,
            totalCount,
            paginator: this
        };

        const rendered = await Paginator.renderPage(ctx, this.spec, items, pageInfo);

        if (totalPages <= 1 && typeof this.spec.controls !== "function") {
            if (ctx.isInteraction) {
                return await ctx.reply(rendered, ctx.ephemeral ? { ephemeral: true } : {});
            }

            return rendered;
        }

        const interactionMode = ctx.ephemeral ? InteractionModes.authorOnly : this.interactionMode,
            sessionComponent = options.sessionComponent ?? this;

        this.createSession(ctx, { component: sessionComponent, interactionMode });

        const { payload, activate } = this._preparePage(rendered, items, pageInfo);

        activate?.();

        if (totalPages <= 1 && !ctx.isInteraction) {
            return payload;
        }

        return await this.replyWithSession(ctx, payload);
    }

    async refresh(ctx) {
        return await this._updatePage(ctx, this.page);
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (componentId.prefix !== this.prefix) {
            return false;
        }

        const canUpdate = ctx.isAuthor || this.interactionMode === InteractionModes.anyone,
            { action } = componentId;

        if (action === "jump" && !interaction.isModalSubmit()) {
            await ctx.showModal(this._createJumpModal());
            return true;
        }

        const targetPage = Paginator._resolveInteractionTargetPage(interaction, action, this.page, this.totalPages);

        if (targetPage === null || (targetPage === this.page && canUpdate)) {
            if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
                await ctx.deferUpdate();
            }

            return true;
        }

        if (!canUpdate) {
            return await this._sendEphemeralPage(ctx, interaction, targetPage);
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

    static _readArg(ctx, name) {
        if (typeof ctx.parseArgs === "function") {
            const { results } = ctx.parseArgs();

            if (results.has(name)) {
                return results.get(name).value;
            }
        }

        return typeof ctx.arg === "function" ? ctx.arg(name) : undefined;
    }

    static async _handleRenderOverflow(rendered, items, spec, ctx) {
        if (!TypeTester.isObject(rendered)) {
            return rendered;
        }

        const embeds = rendered.embeds;

        if (Util.empty(embeds) || typeof spec.formatDump !== "function") {
            return rendered;
        }

        const embedLimits = ctx.handler != null ? ctx.handler.getLimits().embed : [DiscordUtil.embedCharLimit],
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

    static _createButton(sessionId, action, disabled) {
        return new ButtonBuilder()
            .setCustomId(ComponentSession.createCustomId(Paginator.customIdPrefix, action, sessionId))
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled);
    }

    _preparePage(rendered, items, pageInfo) {
        const controls = this.spec.controls,
            extra = typeof controls === "function" ? controls(items, this, pageInfo) : null;

        const payload = Paginator.formatRendered(rendered),
            components = [...(payload.components ?? []), ...(extra?.rows ?? [])];

        if (this.totalPages > 1) {
            components.push(Paginator.createPaginationRow(this.session.id, pageInfo.page, this.totalPages));
        }

        return { payload: { ...payload, components }, activate: extra?.activate ?? null };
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

    async _sendEphemeralPage(ctx, interaction, targetPage) {
        const newCtx = ctx.clone({
            author: interaction.user,
            user: interaction.user,
            isAuthor: true,
            ephemeral: true,
            page: targetPage,
            limit: this.pageSize
        });

        const cloneSpec = { ...this.spec };
        delete cloneSpec.initialData;

        const clone = new Paginator({
            ...cloneSpec,
            page: targetPage,
            limit: this.pageSize,
            window: this.window,
            interactionMode: InteractionModes.authorOnly
        });

        await clone.send(newCtx);
        return true;
    }

    async _updatePage(ctx, targetPage) {
        const offset = (targetPage - 1) * this.pageSize,
            { items, totalCount } = await Paginator.fetchPageData(
                this.spec,
                { page: targetPage, limit: this.pageSize, offset, paginator: this },
                ctx
            );

        const totalPages = Math.max(1, Math.ceil(totalCount / this.pageSize)),
            page = Util.clamp(targetPage, 1, totalPages);

        const pageInfo = {
            page,
            limit: this.pageSize,
            pageSize: this.pageSize,
            totalPages,
            totalCount,
            paginator: this
        };

        const rendered = await Paginator.renderPage(ctx, this.spec, items, pageInfo),
            { payload, activate } = this._preparePage(rendered, items, pageInfo);

        await ctx.update({ content: "", embeds: [], files: [], attachments: [], components: [], ...payload });

        this.totalCount = totalCount;
        this.totalPages = totalPages;
        this.page = page;
        activate?.();

        return true;
    }
}

export default Paginator;
