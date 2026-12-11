import TagManager from "../../managers/database/TagManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, list, paragraphs } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

function formatTagList(tags, startIndex = 0) {
    return list(
        tags.map(tag => tag.format()),
        { ordered: true, start: startIndex + 1 }
    );
}

function formatFullTags(tags) {
    const [newTags, oldTags] = ArrayUtil.split(tags, tag => tag.isOld);

    const sections = [];

    if (!Util.empty(newTags)) {
        sections.push(fmt`${getConfig().botName} tags:\n${formatTagList(newTags)}`);
    }

    if (!Util.empty(oldTags)) {
        sections.push(fmt`OG Leveret tags:\n${formatTagList(oldTags)}`);
    }

    return paragraphs(sections);
}

class TagListCommand {
    static defaultLimit = TagManager.defaultListLimit;

    static info = {
        name: "list",
        parent: "tag",
        subcommand: true,
        args: "[user] [--page <num>] [--limit <num>] [--all]",
        description: "List all tags registered under your account, or under another specified user's account.",
        usage: "- [user]: Username, mention, or user ID to inspect tags for (defaults to yourself).",
        arguments: [
            ...Paginator.getArguments({ defaultLimit: TagListCommand.defaultLimit }),
            {
                name: "userName",
                kind: "positional",
                index: 0
            }
        ]
    };

    async handler(ctx) {
        let user = ctx.msg.author;

        const u_name = ctx.arg("userName");

        if (Util.nonemptyString(u_name)) {
            const find = Util.first(await getClient().findUsers(u_name, { sv_id: ctx.guildId }));

            if (typeof find === "undefined") {
                return fmt(true)`${configEmoji("warn")} User ${code(u_name)} not found.`;
            }

            user = find.user;
        }

        const paginationOpts = Paginator.getOptions(ctx, {
            defaultLimit: TagListCommand.defaultLimit
        });

        const listOptions = {
            user: user.id,
            all: Boolean(paginationOpts.all)
        };

        const userSubject = user === ctx.msg.author ? "You have" : fmt`User ${code(user.username)} has`,
            header = fmt(true)`${configEmoji("info")} ${userSubject} the following tags:`;

        const formatEmpty = () => {
            if (user === ctx.msg.author) {
                const usage = this.getSubcmd("dump").formatArgsHelp("").render(false);
                return fmt(
                    true
                )`${configEmoji("info")} You don't have any tags. If you want to see the list of all available tags, use ${code(usage)}.`;
            }

            return fmt(true)`${configEmoji("info")} ${userSubject} ${bold("no")} tags.`;
        };

        if (paginationOpts.all) {
            const { items } = await getClient().tagManager.list(listOptions, { all: true });

            if (Util.empty(items)) {
                return formatEmpty();
            }

            return await Paginator.dumpAll(ctx, {
                items,
                dumpHeader: header,
                formatDump: formatFullTags,
                filename: "tags.txt"
            });
        }

        const { items, totalCount } = await getClient().tagManager.list(listOptions, paginationOpts);

        if (totalCount < 1) {
            return formatEmpty();
        }

        const s = totalCount === 1 ? "" : "s",
            footer = `${totalCount} total tag${s}`;

        return await new PageView({
            defaultLimit: TagListCommand.defaultLimit,
            initialData: {
                items,
                totalCount,
                page: paginationOpts.page
            },

            fetch: async ({ page, limit, offset }) =>
                await getClient().tagManager.list(listOptions, {
                    page,
                    limit,
                    offset
                }),

            render: (items, { page, pageSize }) => {
                const startIndex = (page - 1) * pageSize,
                    desc = formatTagList(items, startIndex).render(true);

                return ReplyView.withEmbed(header, { description: desc, footer: { text: footer } });
            },

            dumpHeader: header,
            formatDump: async () => {
                const allTags = await getClient().tagManager.list(listOptions, { all: true });
                return formatFullTags(allTags.items);
            },
            filename: "tags.txt"
        }).send(ctx, { pageOptions: paginationOpts });
    }
}

export default TagListCommand;
