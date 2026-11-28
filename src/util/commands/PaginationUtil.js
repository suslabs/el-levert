import { EmbedBuilder } from "discord.js";

import CommandReaderKinds from "../../parsers/command/reader/CommandReaderKinds.js";

import { getEmoji } from "../../LevertClient.js";

import Util from "../Util.js";
import ArrayUtil from "../ArrayUtil.js";
import DiscordUtil from "../DiscordUtil.js";
import ObjectUtil from "../ObjectUtil.js";
import TypeTester from "../TypeTester.js";
import CaseUtil from "../misc/CaseUtil.js";

import UtilError from "../../errors/UtilError.js";

const PaginationUtil = Object.freeze({
    defaultLimit: 10,

    _makeArg: (name, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const kebab = CaseUtil.toKebabCase(name),
            aliases = ArrayUtil.unique([...(options.aliases ?? []), ...(kebab === name ? [] : [kebab])]);

        return Object.freeze({
            name,
            kind: CommandReaderKinds.option,
            ...options,
            ...(Util.empty(aliases) ? {} : { aliases })
        });
    },

    _readArg: (ctx, name) => {
        if (typeof ctx.parseArgs === "function") {
            const { results } = ctx.parseArgs();

            if (results.has(name)) {
                return results.get(name).value;
            }
        }

        return typeof ctx.arg === "function" ? ctx.arg(name) : undefined;
    },

    getPaginationArguments: (options = {}) => {
        options = ObjectUtil.guaranteeObject(options);

        const defaultLimit = options.defaultLimit ?? PaginationUtil.defaultLimit,
            pageName = options.pageName ?? "page",
            limitName = options.limitName ?? "limit",
            allName = options.allName ?? "all";

        return [
            PaginationUtil._makeArg(pageName, {
                shorthand: "p",
                aliases: ["p"],
                type: "integer"
            }),
            PaginationUtil._makeArg(limitName, {
                shorthand: "l",
                aliases: ["l"],
                type: "integer",
                defaultValue: defaultLimit
            }),
            PaginationUtil._makeArg(allName, {
                shorthand: "a",
                aliases: ["a"],
                type: "boolean"
            })
        ];
    },

    getPaginationOptions: (ctx, options = {}) => {
        options = ObjectUtil.guaranteeObject(options);

        const pageName = options.pageName ?? "page",
            limitName = options.limitName ?? "limit",
            allName = options.allName ?? "all",
            defaultLimit = options.defaultLimit ?? PaginationUtil.defaultLimit,
            maxLimit = options.maxLimit ?? 50;

        const rawAll = PaginationUtil._readArg(ctx, allName) ?? PaginationUtil._readArg(ctx, "all"),
            commandName = ctx.commandName ?? "";

        const all =
            Boolean(rawAll) || options.all === true || commandName.endsWith("all") || commandName.endsWith("_all");

        const rawLimit =
                options.limit ??
                PaginationUtil._readArg(ctx, limitName) ??
                PaginationUtil._readArg(ctx, "limit") ??
                defaultLimit,
            limit = Util.clamp(Number.isFinite(rawLimit) ? rawLimit : defaultLimit, 1, maxLimit);

        const rawPage =
                options.page ?? PaginationUtil._readArg(ctx, pageName) ?? PaginationUtil._readArg(ctx, "page") ?? 1,
            page = Math.max(1, Number.isFinite(rawPage) ? Math.trunc(rawPage) : 1),
            offset = options.offset ?? (page - 1) * limit;

        return { page, limit, offset, all };
    },

    extractPageResult: result => {
        if (result == null) {
            return { items: [], totalCount: 0 };
        }

        const items = Array.isArray(result) ? result : (result.items ?? result.results ?? []),
            totalCount = result.totalCount ?? result.total ?? result.count ?? items.length;

        return { items, totalCount };
    },

    fetchPageData: async (spec, request, ctx) => {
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

        return PaginationUtil.extractPageResult(await fetch(request, ctx));
    },

    _handleRenderOverflow: async (rendered, items, spec, ctx) => {
        if (!TypeTester.isObject(rendered)) {
            return rendered;
        }

        const embeds = rendered.embeds;

        if (Util.empty(embeds) || typeof spec.formatDump !== "function") {
            return rendered;
        }

        const embedLimits = ctx.handler?.getLimits().embed ?? [DiscordUtil.embedCharLimit],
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
    },

    renderPage: async (ctx, spec, items, info) => {
        const render = spec.render;

        if (typeof render !== "function") {
            throw new UtilError("Pagination requires a page renderer.");
        }

        const rendered = await render(items, info, ctx);
        return await PaginationUtil._handleRenderOverflow(rendered, items, spec, ctx);
    },

    formatRendered: rendered => {
        if (typeof rendered === "string") {
            return { content: rendered };
        }

        return ObjectUtil.guaranteeObject(rendered);
    },

    dumpAll: async (ctx, spec) => {
        spec = ObjectUtil.guaranteeObject(spec);

        const { items } = await PaginationUtil.fetchPageData(
            spec,
            { page: 1, limit: Infinity, offset: 0, all: true },
            ctx
        );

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

        const embedLimits = ctx.handler?.getLimits().embed ?? [DiscordUtil.embedCharLimit],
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
});

export default PaginationUtil;
