import AITool from "../AITool.js";

import AIPhases from "../../../structures/ai/AIPhases.js";

import { getClient, getLogger } from "../../../LevertClient.js";

import ToolParams from "../../../util/ai/ToolParams.js";

class SearchWebTool extends AITool {
    static info = {
        name: "search_web",
        emoji: "🌐",
        phase: AIPhases.searching,
        description:
            "Web search for general, current or external facts. Results include titles, links, snippets, page text, and image URLs when available.",
        parameters: ToolParams.object(
            {
                query: ToolParams.string("Short search query."),
                limit: ToolParams.integer("Results, 1-8 (default 5).")
            },
            ["query"]
        )
    };

    static quick = true;

    static maxCalls = 4;

    static defaultLimit = 5;
    static maxLimit = 8;

    static lookupSpec = Object.freeze({ order: 2 });

    load(aiManager) {
        if (!aiManager.webSearcher.available) {
            getLogger().error('Cannot initialize "search_web" tool without any available web search backend.');
            return false;
        }
    }

    isAvailable() {
        const webSearcher = getClient().aiManager.webSearcher;
        return webSearcher?.available ?? typeof webSearcher?.search === "function";
    }

    getStatus(args) {
        return `Searching the web for "${this.formatArg(args.query)}"`;
    }

    async execute(args, session) {
        const query = this.requireString(args, "query"),
            limit = this.getLimit(args);

        return await getClient().aiManager.webSearcher.search(query, limit, session.toolTimeout());
    }

    async preLookup(subject, session) {
        const [web] = await session.runToolCalls([{ name: this.name, args: { query: subject } }]);
        return { web };
    }
}

export default SearchWebTool;
