import TagManager from "../../managers/database/TagManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import LeaderboardTypes from "../../util/commands/LeaderboardTypes.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, list, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

const isUses = type => type === LeaderboardTypes.uses || type === LeaderboardTypes.usage;

function formatLeaderboard(leaderboard, type, startIndex = 0) {
    const rows = leaderboard.map(entry => {
        let name, value;

        if (isUses(type)) {
            const s = entry.exists ? "" : "*";
            name = entry.name + s;
        } else {
            name = entry.username;
        }

        switch (type) {
            case LeaderboardTypes.size:
                value = fmt`${bold(number(entry.quota, 2))} kb`;
                break;
            case LeaderboardTypes.count:
                value = fmt`${bold(number(entry.count))} tag${Util.s(entry.count)}`;
                break;
            default:
                value = fmt`${bold(number(entry.count))} use${Util.s(entry.count)}`;
                break;
        }

        return fmt`${code(name)}: ${value}`;
    });

    return list(rows, { ordered: true, start: startIndex + 1 });
}

function formatUserTags(tags, startIndex = 0) {
    const rows = tags.map(tag => fmt`${code(tag.name)}: ${bold(number(tag.uses))} use${Util.s(tag.uses)}`);
    return list(rows, { ordered: true, start: startIndex + 1 });
}

function parseRanking(args) {
    const [first, second, third] = args,
        type = first.toLowerCase(),
        secondType = second?.toLowerCase(),
        thirdType = third?.toLowerCase();

    switch (type) {
        case LeaderboardTypes.user:
            if (isUses(secondType)) {
                return { query: third, usage: true };
            }

            return { query: second, usage: isUses(thirdType) };
        case LeaderboardTypes.uses:
        case LeaderboardTypes.usage:
            if (secondType === LeaderboardTypes.user) {
                return { query: third, usage: true };
            }

            if (
                typeof second !== "undefined" &&
                (DiscordUtil.parseUserToken(second) !== null || Number.isNaN(Util.parseInt(second)))
            ) {
                return { query: second, usage: true };
            }

            return { type, limit: second };
        case LeaderboardTypes.count:
        case LeaderboardTypes.size:
            return { type, limit: second };
        default:
            return { query: first, usage: isUses(secondType) };
    }
}

async function showUser(ctx, ranking) {
    const { target, error } = await UserCommandUtil.resolve(ctx, ranking.query, { defaultSelf: true, fallback: true });

    if (error) {
        return fmt`${configEmoji("warn")} ${error}`;
    }

    const label = target.isSelf ? "Your" : fmt`User ${code(target.username)}'s`,
        subject = target.isSelf ? "You have" : fmt`User ${code(target.username)} has`;

    const manager = getClient().tagManager;

    const filter = { user: target.id, onlyUsed: ranking.usage },
        pageOptions = Paginator.getOptions(ctx, {
            defaultLimit: TagLeaderboardCommand.defaultLimit,
            maxLimit: TagLeaderboardCommand.maxLimit
        }),
        stats = await manager.userLeaderboard(filter, ranking.usage ? pageOptions : { limit: 0 });

    if (stats === null) {
        return fmt`${configEmoji("info")} ${subject} ${bold("no")} tags.`;
    }

    if (!ranking.usage) {
        const quota = fmt`${number(stats.quota, 2)} kb`;

        const positions = list([
            fmt`Count: ${bold("#" + stats.countPos)} (${bold(number(stats.count))} tag${Util.s(stats.count)})`,
            fmt`Size: ${bold("#" + stats.sizePos)} (${bold(quota)})`
        ]);

        return fmt`${configEmoji("info")} ${label} leaderboard positions:\n${positions}`;
    }

    if (stats.totalCount === 0) {
        return fmt`${configEmoji("info")} ${subject} ${bold("no")} tags with usage.`;
    }

    const header = fmt`${configEmoji("info")} ${label} tag usage:`,
        dump = {
            dumpHeader: header,
            formatDump: items => formatUserTags(items),
            filename: `usage_${target.id}.txt`
        };

    if (pageOptions.all) {
        return await Paginator.dumpAll(ctx, { ...dump, items: stats.items });
    }

    const view = new PageView({
        ...dump,
        initialData: { items: stats.items, totalCount: stats.totalCount, page: pageOptions.page },
        fetch: async page => {
            const result = await manager.userLeaderboard(filter, page);
            return result ?? { items: [], totalCount: 0 };
        },
        render: (items, { page, pageSize }) => {
            const offset = (page - 1) * pageSize;

            const embed = { description: formatUserTags(items, offset) };
            return ReplyView.withEmbed(header, embed);
        }
    });

    return await view.send(ctx, { pageOptions });
}

class TagLeaderboardCommand {
    static defaultLimit = TagManager.defaultLeaderboardLimit;
    static maxLimit = TagManager.defaultUserLeaderboardLimit;

    static info = {
        name: "leaderboard",
        aliases: ["lb"],
        parent: "tag",
        subcommand: true,
        args: "<count|size|uses|user> [user|limit] [mode] [--page <num>] [--limit <num>] [--all]",
        summary: "Show tag rankings by count, size, usage, or user.",
        description: "Rank users by tag count or size, rank tags by usage, or show one user's positions and usage.",
        usage: "Try count 10, size, uses, user [target] [uses] or uses user [target]. A target can be me, self, a quoted name, mention or ID. User mode defaults to yourself. In uses mode a Discord ID selects a user and ordinary numbers set the page size (max 50).",
        parser: { requireArgs: true },
        arguments: [...Paginator.getArguments(), { name: "ranking", kind: "list", type: "string" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const args = ctx.arg("ranking");

        if (Util.empty(args)) {
            return this.formatUsageReply();
        }

        const ranking = parseRanking(args),
            type = ranking.type;

        if (typeof type === "undefined") {
            return await showUser(ctx, ranking);
        }

        let limit;

        if (typeof ranking.limit !== "undefined") {
            limit = Util.parseInt(ranking.limit);

            if (Number.isNaN(limit) || limit < 1) {
                return fmt`${configEmoji("warn")} Invalid limit: ${ranking.limit}`;
            }

            limit = Util.clamp(limit, 1, TagLeaderboardCommand.maxLimit);
        }

        const header = fmt`${configEmoji("info")} Tag ${type} leaderboard:`,
            emptyDesc = isUses(type) ? "with usage" : "registered";

        const view = new PageView({
            limit,
            defaultLimit: TagLeaderboardCommand.defaultLimit,
            maxLimit: TagLeaderboardCommand.maxLimit,
            fetch: page => getClient().tagManager.leaderboard(type, page),
            render: (items, { page, pageSize }) => {
                const offset = (page - 1) * pageSize;

                const embed = { description: formatLeaderboard(items, type, offset) };
                return ReplyView.withEmbed(header, embed);
            },
            emptyMessage: fmt`${configEmoji("info")} There are ${bold("no")} tags ${emptyDesc}.`,
            dumpHeader: header,
            formatDump: items => formatLeaderboard(items, type),
            filename: `leaderboard_${type}.txt`
        });

        return await view.send(ctx);
    }
}

export default TagLeaderboardCommand;
