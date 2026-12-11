import TagManager from "../../managers/database/TagManager.js";

import ContentComponent from "../../structures/components/ContentComponent.js";
import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, configEmoji, join, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

class TagSearchCommand {
    static defaultResultLimit = TagManager.defaultSearchLimit;
    static maxResultLimit = 100;

    static info = {
        name: "search",
        aliases: ["find"],
        parent: "tag",
        subcommand: true,
        args: "<name> [limit|all] [--page <num>] [--limit <num>] [--all]",
        description: "Search for tags by matching names against a query string using substring or similarity matching.",
        usage: "- <name>: Query string to match against tag names.\n- [limit|all]: Maximum results to display, or 'all'.",
        parser: {
            requireArgs: true
        },
        arguments: [
            ...Paginator.getArguments({
                defaultLimit: TagSearchCommand.defaultResultLimit,
                maxLimit: TagSearchCommand.maxResultLimit
            }),
            {
                name: "tagName",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "resultText",
                kind: "positional",
                index: 1,
                lowercase: true
            }
        ]
    };

    async handler(ctx) {
        let t_name = ctx.arg("tagName"),
            m_text = ctx.arg("resultText"),
            all = m_text === "all";

        {
            let err;
            [t_name, err] = getClient().tagManager.checkName(t_name, false);

            if (err !== null) {
                return `${getEmoji("warn")} ${err}.`;
            }
        }

        const paginationOpts = Paginator.getOptions(ctx, {
            defaultLimit: TagSearchCommand.defaultResultLimit,
            maxLimit: TagSearchCommand.maxResultLimit
        });

        const isAll = paginationOpts.all || all;

        let customLimit = null;

        if (!Util.empty(m_text) && !isAll) {
            const parsed = Util.parseInt(m_text);

            if (Number.isNaN(parsed) || parsed < 1) {
                return fmt(true)`${configEmoji("warn")} Invalid number: ${m_text}`;
            }

            customLimit = Util.clamp(parsed, 1, TagSearchCommand.maxResultLimit);
        }

        const pageSize = customLimit ?? paginationOpts.limit;

        if (isAll) {
            const { results: find } = await getClient().tagManager.search(t_name, {}, { all: true });

            if (Util.empty(find)) {
                return fmt(true)`${configEmoji("info")} Found ${bold("no")} similar tags.`;
            }

            const s = Util.single(find) ? "" : "s",
                count = number(find.length),
                header = fmt`${configEmoji("info")} Found ${bold(count)} similar tag${s}:`;

            if (find.length > 2 * TagSearchCommand.defaultResultLimit) {
                return {
                    content: header.render(true),
                    ...DiscordUtil.getFileAttach(find.join("\n"), "tags.txt")
                };
            }

            return fmt(true)`${header} ${this.parentCmd.formatNames(find)}`;
        }

        const { results, totalCount, other } = await getClient().tagManager.search(
            t_name,
            {},
            { page: paginationOpts.page, limit: pageSize }
        );

        if (totalCount === 0) {
            return fmt(true)`${configEmoji("info")} Found ${bold("no")} similar tags.`;
        }

        const plus = other.oversized ? "+" : "",
            s = totalCount === 1 ? "" : "s",
            count = fmt`${number(totalCount)}${plus}`,
            header = fmt`${configEmoji("info")} Found ${bold(count)} similar tag${s}:`;

        if (paginationOpts.page === 1 && totalCount <= TagSearchCommand.defaultResultLimit && totalCount <= pageSize) {
            return fmt(true)`${header} ${this.parentCmd.formatNames(results)}`;
        }

        return await new PageView({
            initialData: {
                items: results,
                totalCount,
                page: paginationOpts.page
            },
            limit: pageSize,
            maxLimit: TagSearchCommand.maxResultLimit,

            fetch: async ({ page, limit, offset }) => {
                const { results, totalCount } = await getClient().tagManager.search(
                    t_name,
                    {},
                    { page, limit, offset }
                );
                return { items: results, totalCount };
            },

            render: items => new ReplyView([new ContentComponent(fmt`${header} ${this.parentCmd.formatNames(items)}`)]),

            dumpHeader: header.render(true),
            formatDump: async () => {
                const { results: dumpItems } = await getClient().tagManager.search(t_name, {}, { all: true });
                return join(dumpItems, "\n");
            },
            filename: "tags.txt"
        }).send(ctx);
    }
}

export default TagSearchCommand;
