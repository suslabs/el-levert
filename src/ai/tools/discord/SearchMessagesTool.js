import { DiscordAPIError, MessageSearchAuthorType, MessageSearchHasType } from "discord.js";

import MessageHistoryTool from "./MessageHistoryTool.js";

import AIPhases from "../../../structures/ai/AIPhases.js";

import { getClient } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import DiscordUtil from "../../../util/DiscordUtil.js";
import ToolParams from "../../../util/ai/ToolParams.js";

import AIError from "../../../errors/AIError.js";

class SearchMessagesTool extends MessageHistoryTool {
    static info = {
        name: "search_messages",
        emoji: "🔍",
        phase: AIPhases.searching,
        description:
            "Search server messages with Discord's search API (only channels the asking user can see) across the server or in one channel. Supports text queries and filters (authorId, has, pinned, mentions, since, until).",
        parameters: ToolParams.object({
            query: ToolParams.string("Search text."),
            channelId: ToolParams.string("Channel ID or <#mention>; omit to search all accessible server channels."),
            authorId: ToolParams.string("Only messages by this user ID or mention."),
            mentions: ToolParams.string("Only messages mentioning this user ID or mention."),
            has: ToolParams.stringArray(
                "Filter by content type: image, video, file, embed, link, sticker, poll, sound."
            ),
            pinned: ToolParams.boolean("Only pinned (true) or unpinned (false) messages."),
            since: ToolParams.string("ISO date/time lower bound."),
            until: ToolParams.string("ISO date/time upper bound."),
            includeBots: ToolParams.boolean("Include bot messages (default true)."),
            sortBy: ToolParams.string('Sort order mode: "timestamp" (default) or "relevance".', {
                enum: ["timestamp", "relevance"]
            }),
            sortOrder: ToolParams.string('Sort direction: "desc" (newest, default) or "asc" (oldest).', {
                enum: ["desc", "asc"]
            }),
            offset: ToolParams.integer("Result offset for pagination, 0-9975 (default 0)."),
            limit: ToolParams.integer("Max matches, 1-25 (default 10).")
        })
    };

    static maxCalls = 4;

    static defaultLimit = 10;
    static maxLimit = 25;

    isAvailable(session) {
        return session.request.guild !== null;
    }

    getStatus(args) {
        return Util.nonemptyString(args.query)
            ? `Searching messages for "${this.formatArg(args.query)}"`
            : "Searching messages";
    }

    async execute(args, session) {
        const query = String(args.query ?? "").trim(),
            limit = this.getLimit(args);

        const authorId = DiscordUtil.parseUserId(args.authorId),
            mentionsId = DiscordUtil.parseUserId(args.mentions),
            includeBots = args.includeBots ?? true;

        const hasTypes = SearchMessagesTool._parseHasArg(args.has),
            pinned = typeof args.pinned === "boolean" ? args.pinned : null;

        const since = SearchMessagesTool._parseDateArg(args.since, "since"),
            until = SearchMessagesTool._parseDateArg(args.until, "until");

        const hasFilters =
            !Util.empty(query) ||
            authorId !== null ||
            mentionsId !== null ||
            !Util.empty(hasTypes) ||
            pinned !== null ||
            since !== null ||
            until !== null ||
            !includeBots;

        if (!hasFilters) {
            throw new AIError(
                "Provide a search query or at least one filter (authorId, has, pinned, mentions, since, until), or use fetch_recent_messages"
            );
        }

        const request = session.request,
            hasChannelArg = Util.nonemptyString(args.channelId),
            channelId = hasChannelArg ? DiscordUtil.parseChannelId(args.channelId) : null;

        if (hasChannelArg && channelId === null) {
            throw new AIError("Invalid channelId");
        }

        const searchOptions = {
            checkAccess: true,
            user_id: request.author.id,
            channelId
        };

        const queryOptions = {
            limit,
            offset: args.offset > 0 ? args.offset : undefined,
            sort_by: args.sortBy ?? "timestamp",
            sort_order: args.sortOrder ?? "desc",
            include_nsfw: request.channel?.nsfw === true,
            content: Util.empty(query) ? undefined : query,
            author_id: authorId === null ? undefined : [authorId],
            author_type: authorId === null && !includeBots ? [MessageSearchAuthorType.NotBot] : undefined,
            mentions: mentionsId === null ? undefined : [mentionsId],
            has: Util.empty(hasTypes) ? undefined : hasTypes,
            pinned,
            min_id: since === null ? undefined : DiscordUtil.snowflakeFromDate(since),
            max_id: until === null ? undefined : DiscordUtil.snowflakeFromDate(until)
        };

        let res;

        try {
            res = await getClient().searchMessages(request.guild, searchOptions, queryOptions);
        } catch (err) {
            if (err instanceof DiscordAPIError || err.name === "ClientError") {
                throw new AIError(err.message);
            }

            throw err;
        }

        if (res === null) {
            throw new AIError(
                "That channel or server can't be searched (it doesn't exist, or you can't access it)",
                channelId
            );
        }

        const excludedId = request.msg?.id,
            matches = res.messages.filter(msg => msg.id !== excludedId).slice(0, limit);

        const out = {
            totalResults: res.totalResults,
            count: matches.length,
            messages: await this.formatMessages(matches)
        };

        if (res.doingDeepHistoricalIndex) {
            out.indexing = true;
        }

        if (Util.empty(matches)) {
            out.note = Util.nonemptyString(query)
                ? `No messages matching "${query}" found.`
                : "No messages matched your search filters.";
        }

        return out;
    }

    static _validHasTypes = new Set(Object.values(MessageSearchHasType));

    static _parseHasArg(hasList) {
        if (!Array.isArray(hasList) || Util.empty(hasList)) {
            return [];
        }

        return hasList
            .map(item => String(item).trim().toLowerCase())
            .filter(item => SearchMessagesTool._validHasTypes.has(item));
    }

    static _parseDateArg(value, name) {
        if (!Util.nonemptyString(value)) {
            return null;
        }

        const ms = Date.parse(value);

        if (!Number.isFinite(ms)) {
            throw new AIError(`Invalid ${name} date: ${value}`);
        }

        return new Date(Math.max(ms, DiscordUtil.discordEpoch));
    }
}

export default SearchMessagesTool;
