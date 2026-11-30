import { EmbedBuilder } from "discord.js";

import TagManager from "../../managers/database/TagManager.js";

import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";
import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";

import LeaderboardTypes from "../../util/commands/LeaderboardTypes.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";

const isUses = type => type === "uses" || type === "usage";

function formatLeaderboard(leaderboard, type, startIndex = 0, discord = true) {
    return leaderboard
        .map((entry, i) => {
            const index = `${startIndex + i + 1}. `;

            const name = isUses(type) ? `${entry.name}${entry.exists ? "" : "*"}` : entry.user.username;

            const label = discord ? `\`${name}\`: ` : `${name}: `;

            let value;

            switch (type) {
                case "count": {
                    const countNum = Util.formatNumber(entry.count),
                        s = entry.count === 1 ? "" : "s";

                    value = (discord ? `**${countNum}**` : countNum) + ` tag${s}`;
                    break;
                }
                case "size": {
                    const quotaNum = Util.formatNumber(entry.quota, 2);

                    value = (discord ? `**${quotaNum}**` : quotaNum) + " kb";
                    break;
                }
                case "uses":
                case "usage": {
                    const useNum = Util.formatNumber(entry.count),
                        s = entry.count === 1 ? "" : "s";

                    value = (discord ? `**${useNum}**` : useNum) + ` use${s}`;
                    break;
                }
            }

            return `${index}${label}${value}`;
        })
        .join("\n");
}

function formatUserTags(tags, startIndex = 0, discord = true) {
    return tags
        .map((tag, i) => {
            const index = `${startIndex + i + 1}. `,
                name = discord ? `\`${tag.name}\`: ` : `${tag.name}: `,
                useNum = Util.formatNumber(tag.uses),
                s = tag.uses === 1 ? "" : "s";

            return `${index}${name}${discord ? `**${useNum}**` : useNum} use${s}`;
        })
        .join("\n");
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
                userLabel = isSelf ? "Your" : `User \`${user.username}\`'s`,
                userSubject = isSelf ? "You have" : `User \`${user.username}\` has`;

            if (showUsage) {
                const paginationOpts = Paginator.getOptions(ctx, {
                    defaultLimit: TagLeaderboardCommand.defaultLimit,
                    maxLimit: TagLeaderboardCommand.maxLimit
                });

                const filter = { user: user.id, onlyUsed: true },
                    header = `${getEmoji("info")} ${userLabel} tag usage:`;

                if (paginationOpts.all) {
                    const stats = await getClient().tagManager.userLeaderboard(filter, { all: true });

                    if (stats === null) {
                        return `${getEmoji("info")} ${userSubject} **no** tags.`;
                    }

                    if (Util.empty(stats.items)) {
                        return `${getEmoji("info")} ${userSubject} **no** tags with usage.`;
                    }

                    return await Paginator.dumpAll(ctx, {
                        items: stats.items,
                        dumpHeader: header,
                        formatDump: (items, discord = true) => formatUserTags(items, 0, discord),
                        filename: `usage_${user.username}.txt`
                    });
                }

                const initialRes = await getClient().tagManager.userLeaderboard(filter, paginationOpts);

                if (initialRes === null) {
                    return `${getEmoji("info")} ${userSubject} **no** tags.`;
                }

                if (initialRes.totalCount === 0) {
                    return `${getEmoji("info")} ${userSubject} **no** tags with usage.`;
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
                            desc = formatUserTags(items, startIndex, true);

                        return {
                            content: header,
                            embeds: [new EmbedBuilder().setDescription(desc)]
                        };
                    },

                    dumpHeader: header,
                    formatDump: async (items, discord = true) => {
                        const allStats = await getClient().tagManager.userLeaderboard(filter, { all: true });
                        return formatUserTags(allStats.items, 0, discord);
                    },
                    filename: `usage_${user.username}.txt`
                }).send(ctx);
            }

            const stats = await getClient().tagManager.userLeaderboard({ user: user.id }, { limit: 0 });

            if (stats === null) {
                return `${getEmoji("info")} ${userSubject} **no** tags.`;
            }

            const countNum = Util.formatNumber(stats.count),
                quotaNum = Util.formatNumber(stats.quota, 2),
                s = stats.count === 1 ? "" : "s";

            return `${getEmoji("info")} ${userLabel} leaderboard positions:\n- Count: **#${stats.countPos}** (**${countNum}** tag${s})\n- Size: **#${stats.sizePos}** (**${quotaNum} kb**)`;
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
            emptyMsg = `${getEmoji("info")} There are **no** tags ${emptyDesc}.`;

        const filter = { type: l_type, resolveUsers: false },
            header = `${getEmoji("info")} Tag ${l_type} leaderboard:`,
            dumpLeaderboard = async (dumpItems, discord = true) => {
                await getClient().tagManager.resolveLeaderboardUsers(dumpItems, l_type);
                return formatLeaderboard(dumpItems, l_type, 0, discord);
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
                    desc = formatLeaderboard(items, l_type, startIndex, true);

                return {
                    content: header,
                    embeds: [new EmbedBuilder().setDescription(desc)]
                };
            },

            dumpHeader: header,
            formatDump: async (items, discord = true) => {
                const { items: allItems } = await getClient().tagManager.leaderboard(filter, { all: true });
                return await dumpLeaderboard(allItems, discord);
            },
            filename: `leaderboard_${l_type}.txt`
        }).send(ctx);
    }
}

export default TagLeaderboardCommand;
