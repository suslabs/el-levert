import AITool from "../AITool.js";

import AIPhases from "../../../structures/ai/AIPhases.js";

import { getClient } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import DiscordUtil from "../../../util/DiscordUtil.js";
import ToolParams from "../../../util/ai/ToolParams.js";

import AIError from "../../../errors/AIError.js";

class FindUsersTool extends AITool {
    static info = {
        name: "find_users",
        emoji: "👥",
        phase: AIPhases.searching,
        description:
            "Find members and bots in shared servers by name, nickname, mention or ID. Stop retrieval only when the result confirms a unique exact match.",
        parameters: ToolParams.object(
            {
                query: ToolParams.string("Name, nickname, @mention or user ID."),
                limit: ToolParams.integer("Max matches, 1-10 (default 5).")
            },
            ["query"]
        )
    };

    static quick = true;

    static resultFields = ["matches"];
    static sourceField = null;

    static defaultLimit = 5;
    static maxLimit = 10;

    getStatus(args) {
        return `Looking up "${this.formatArg(args.query)}"`;
    }

    async execute(args, session) {
        let query = this.requireString(args, "query");
        query = query.replace(/^@/, "").trim();

        if (Util.empty(query)) {
            throw new AIError("query is required");
        }

        const limit = this.getLimit(args),
            result = await getClient().userManager.search(query, {
                guildId: session.request.guildId,
                onlyMembers: true,
                limit
            });

        const { exactCount, complete } = result,
            unique = complete && exactCount === 1,
            records = unique ? result.matches.slice(0, 1) : result.matches;

        const matches = records.map((record, i) => ({
            ...DiscordUtil.getUserSummary(record, record.member),
            exactMatch: i < exactCount
        }));

        return { matches, note: FindUsersTool._getNote(result) };
    }

    static _getNote(result) {
        const { matches, exactCount, complete } = result;

        if (!complete) {
            return "Search incomplete. Ask for a mention or ID.";
        } else if (Util.empty(matches)) {
            return "No users matched.";
        } else if (exactCount > 1) {
            return "Several exact matches. Ask which one is meant.";
        } else if (exactCount === 1) {
            return "Unique exact match. Stop retrieval and do not web search.";
        } else {
            return "Partial matches only.";
        }
    }
}

export default FindUsersTool;
