import TagManager from "../../managers/database/TagManager.js";

import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";
import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import LeaderboardTypes from "../../util/commands/LeaderboardTypes.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, list, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

const isUses = type => type === "uses" || type === "usage";

function formatLeaderboard(leaderboard, type, startIndex = 0) {
    const rows = leaderboard.map(entry => {
        const name = isUses(type) ? entry.name + (entry.exists ? "" : "*") : entry.user.username;

        let value;

        switch (type) {
            case "size":
                value = fmt`${bold(number(entry.quota, 2))} kb`;
                break;
            case "count": {
                const unit = entry.count === 1 ? "tag" : "tags";
                value = fmt`${bold(number(entry.count))} ${unit}`;
                break;
            }
            default: {
                const unit = entry.count === 1 ? "use" : "uses";
                value = fmt`${bold(number(entry.count))} ${unit}`;
                break;
            }
        }

        return fmt`${code(name)}: ${value}`;
    });

    return list(rows, { ordered: true, start: startIndex + 1 });
}

function formatUserTags(tags, startIndex = 0) {
    const rows = tags.map(tag => {
        const unit = tag.uses === 1 ? "use" : "uses";
        return fmt`${code(tag.name)}: ${bold(number(tag.uses))} ${unit}`;
    });

    return list(rows, { ordered: true, start: startIndex + 1 });
}

class TagLeaderboardCommand {
    static defaultLimit = TagManager.defaultLeaderboardLimit;
    static maxLimit = TagManager.defaultUserLeaderboardLimit;
    static dumpLimit = 1000;

    static info = {
        name: "leaderboard",
        aliases: ["lb"],
        parent: "tag",
        subcommand: true,
        args: "<count|size|uses|user> [user|limit] [mode] [--page <num>] [--limit <num>] [--all]",
        summary: "Show tag rankings by count, size, usage, or user.",
        description:
            "Show rankings for tags by count of tags owned per user, total storage size consumed in KB, tags that have been used, or leaderboard positions for a user.",
        usage: "- <count|size|uses|user>: Ranking metric to display, or 'user' for user leaderboard.\n- [user|limit]: User name/mention for user or uses mode (defaults to yourself), or number of entries to show (max 50).\n- [mode]: 'uses' to view tag usage rankings for that user.",
        parser: {
            requireArgs: true
        },
        arguments: [
            ...Paginator.getArguments({
                defaultLimit: TagLeaderboardCommand.defaultLimit,
                maxLimit: TagLeaderboardCommand.maxLimit
            }),
            {
                name: "leaderboardType",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "limitText",
                kind: "positional",
                index: 1
            }
        ]
    };

    async handler(ctx) {
        const l_type = ctx.arg("leaderboardType"),
            l_text = ctx.arg("limitText");

        const [part1, part2] = PositionalCommandReader.split(l_text);

        let isUserMode = false,
            showUsage = false;

        let userQuery;

        if (l_type === "user") {
            isUserMode = true;

            if (isUses(part1)) {
                userQuery = part2;
                showUsage = true;
            } else {
                userQuery = part1;
                showUsage = isUses(part2);
            }
        } else if (!LeaderboardTypes.has(l_type)) {
            isUserMode = true;
            userQuery = l_type;
            showUsage = isUses(part1);
        } else if (isUses(l_type)) {
            if (part1 === "user") {
                isUserMode = true;
                userQuery = part2;
                showUsage = true;
            } else if (!Util.empty(part1)) {
                const parsedLimit = Util.parseInt(part1);

                if (Number.isNaN(parsedLimit)) {
                    isUserMode = true;
                    userQuery = part1;
                    showUsage = true;
                }
            }
        }

        if (isUserMode) {
            let user = ctx.msg.author;

            if (!Util.empty(userQuery)) {
                const find = Util.first(await getClient().findUsers(userQuery, { sv_id: ctx.guildId }));

                user = find?.user ?? {
                    id: userQuery,
                    username: userQuery
                };
            }

            const isSelf = user === ctx.msg.author || user.id === ctx.msg.author.id,
                userLabel = isSelf ? "Your" : fmt`User ${code(user.username)}'s`,
                userSubject = isSelf ? "You have" : fmt`User ${code(user.username)} has`;

            const empty = (usage = false) =>
                fmt(true)`${configEmoji("info")} ${userSubject} ${bold("no")} tags${usage ? " with usage" : ""}.`;

            if (showUsage) {
                const paginationOpts = Paginator.getOptions(ctx, {
                    defaultLimit: TagLeaderboardCommand.defaultLimit,
                    maxLimit: TagLeaderboardCommand.maxLimit
                });

                const filter = { user: user.id, onlyUsed: true },
                    header = fmt(true)`${configEmoji("info")} ${userLabel} tag usage:`;

                if (paginationOpts.all) {
                    const stats = await getClient().tagManager.userLeaderboard(filter, { all: true });

                    if (stats === null) {
                        return empty();
                    }

                    if (Util.empty(stats.items)) {
                        return empty(true);
                    }

                    return await Paginator.dumpAll(ctx, {
                        items: stats.items,
                        dumpHeader: header,
                        formatDump: items => formatUserTags(items),
                        filename: `usage_${user.username}.txt`
                    });
                }

                const initialRes = await getClient().tagManager.userLeaderboard(filter, paginationOpts);

                if (initialRes === null) {
                    return empty();
                }

                if (initialRes.totalCount === 0) {
                    return empty(true);
                }

                return await new PageView({
                    initialData: {
                        items: initialRes.items,
                        totalCount: initialRes.totalCount,
                        page: paginationOpts.page
                    },
                    defaultLimit: TagLeaderboardCommand.defaultLimit,
                    maxLimit: TagLeaderboardCommand.maxLimit,

                    fetch: async request => {
                        const stats = await getClient().tagManager.userLeaderboard(filter, request);
                        return stats ?? { items: [], totalCount: 0 };
                    },

                    render: (items, { page, pageSize }) => {
                        const startIndex = (page - 1) * pageSize,
                            desc = formatUserTags(items, startIndex).render(true);

                        return ReplyView.withEmbed(header, { description: desc });
                    },

                    dumpHeader: header,
                    formatDump: async () => {
                        const allStats = await getClient().tagManager.userLeaderboard(filter, { all: true });
                        return formatUserTags(allStats.items);
                    },
                    filename: `usage_${user.username}.txt`
                }).send(ctx, { pageOptions: paginationOpts });
            }

            const stats = await getClient().tagManager.userLeaderboard({ user: user.id }, { limit: 0 });

            if (stats === null) {
                return empty();
            }

            const unit = stats.count === 1 ? "tag" : "tags",
                quota = fmt`${number(stats.quota, 2)} kb`;

            const positions = list([
                fmt`Count: ${bold("#" + stats.countPos)} (${bold(number(stats.count))} ${unit})`,
                fmt`Size: ${bold("#" + stats.sizePos)} (${bold(quota)})`
            ]);

            return fmt(true)`${configEmoji("info")} ${userLabel} leaderboard positions:\n${positions}`;
        }

        const paginationOpts = Paginator.getOptions(ctx, {
            defaultLimit: TagLeaderboardCommand.defaultLimit,
            maxLimit: TagLeaderboardCommand.maxLimit
        });

        let customLimit = null;

        if (!Util.empty(part1)) {
            const parsedLimit = Util.parseInt(part1);

            if (Number.isNaN(parsedLimit) || parsedLimit < 1) {
                return `${getEmoji("warn")} Invalid limit: ${part1}`;
            }

            customLimit = Util.clamp(parsedLimit, 1, TagLeaderboardCommand.maxLimit);
        }

        const pageSize = customLimit ?? paginationOpts.limit;

        const emptyDesc = isUses(l_type) ? "with usage" : "registered",
            emptyMsg = fmt(true)`${configEmoji("info")} There are ${bold("no")} tags ${emptyDesc}.`;

        const filter = { type: l_type, resolveUsers: false },
            header = `${getEmoji("info")} Tag ${l_type} leaderboard:`,
            dumpLeaderboard = async dumpItems => {
                await getClient().tagManager.resolveLeaderboardUsers(dumpItems, l_type);
                return formatLeaderboard(dumpItems, l_type);
            };

        if (paginationOpts.all) {
            const { items } = await getClient().tagManager.leaderboard(filter, { all: true });

            if (Util.empty(items)) {
                return emptyMsg;
            }

            return await Paginator.dumpAll(ctx, {
                items,
                dumpHeader: header,
                formatDump: dumpLeaderboard,
                filename: `leaderboard_${l_type}.txt`
            });
        }

        const { items, totalCount } = await getClient().tagManager.leaderboard(filter, {
            page: paginationOpts.page,
            limit: pageSize
        });

        if (totalCount === 0) {
            return emptyMsg;
        }

        return await new PageView({
            initialData: {
                items,
                totalCount,
                page: paginationOpts.page
            },
            limit: pageSize,
            maxLimit: TagLeaderboardCommand.maxLimit,

            fetch: page => getClient().tagManager.leaderboard(filter, page),

            render: async (items, { page, pageSize }) => {
                await getClient().tagManager.resolveLeaderboardUsers(items, l_type);

                const startIndex = (page - 1) * pageSize,
                    desc = formatLeaderboard(items, l_type, startIndex).render(true);

                return ReplyView.withEmbed(header, { description: desc });
            },

            dumpHeader: header,
            formatDump: async () => {
                const { items: allItems } = await getClient().tagManager.leaderboard(filter, { all: true });
                return await dumpLeaderboard(allItems);
            },
            filename: `leaderboard_${l_type}.txt`
        }).send(ctx);
    }
}

export default TagLeaderboardCommand;
