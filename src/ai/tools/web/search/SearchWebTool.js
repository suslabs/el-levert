import WebSearchBase from "./WebSearchBase.js";

import AIPhases from "../../../../structures/ai/AIPhases.js";

class SearchWebTool extends WebSearchBase {
    static info = {
        name: "search_web",
        emoji: "🌐",
        phase: AIPhases.searching,
        description:
            "Web search for general, current or external facts. Results include titles, links, snippets, and page text.",
        parameters: WebSearchBase.searchParameters("Short search query.")
    };

    static quick = true;

    static lookupSpec = Object.freeze({ order: 2 });

    async preLookup(subject, session) {
        const [web] = await session.runToolCalls([{ name: this.name, args: { query: subject } }]);
        return { web };
    }
}

export default SearchWebTool;
