import WebTool from "../WebTool.js";

import { getClient, getLogger } from "../../../../LevertClient.js";

import ToolParams from "../../../../util/ai/ToolParams.js";

class WebSearchBase extends WebTool {
    static resultFields = ["results"];
    static sourceField = "url";

    static maxCalls = 4;

    static defaultLimit = 5;
    static maxLimit = 8;

    static searchLabel = "web search";
    static statusVerb = "Searching the web for";

    static searchParameters(queryDescription) {
        return ToolParams.object(
            {
                query: ToolParams.string(queryDescription),
                limit: ToolParams.integer(
                    `Results, 1-${WebSearchBase.maxLimit} (default ${WebSearchBase.defaultLimit}).`
                )
            },
            ["query"]
        );
    }

    load(aiManager) {
        if (!this.hasBackend(aiManager.webSearcher)) {
            getLogger().error(
                `Cannot initialize "${this.name}" tool without any available ${this.constructor.searchLabel} backend.`
            );

            return false;
        }
    }

    hasBackend(webSearcher) {
        return webSearcher.available;
    }

    getStatus(args) {
        return `${this.constructor.statusVerb} "${this.formatArg(args.query)}"`;
    }

    async execute(args, session) {
        const query = this.requireString(args, "query"),
            limit = this.getLimit(args);

        return await this.runSearch(getClient().aiManager.webSearcher, query, limit, session.toolTimeout());
    }

    async runSearch(webSearcher, query, limit, timeout) {
        return await webSearcher.search(query, limit, timeout);
    }
}

export default WebSearchBase;
