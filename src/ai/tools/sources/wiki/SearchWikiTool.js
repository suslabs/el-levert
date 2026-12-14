import SourceTool from "../SourceTool.js";
import ReadWikiTool from "./ReadWikiTool.js";

import AICallLedger from "../../../../structures/ai/AICallLedger.js";

import AIPhases from "../../../../structures/ai/AIPhases.js";
import KnowledgeSourceTypes from "../../../../sources/KnowledgeSourceTypes.js";

import { getClient } from "../../../../LevertClient.js";

import Util from "../../../../util/Util.js";
import ToolParams from "../../../../util/ai/ToolParams.js";

class SearchWikiTool extends SourceTool {
    static info = {
        name: "search_wikipedia",
        emoji: "📚",
        phase: AIPhases.searching,
        description:
            "Search Wikipedia for encyclopedic facts (people, places, history, science, definitions). Read a result in full with read_wikipedia.",
        parameters: ToolParams.object(
            {
                query: ToolParams.string("Search keywords."),
                language: ToolParams.string('Wikipedia language code, e.g. "en", "de" (default "en").'),
                limit: ToolParams.integer("Results, 1-8 (default 5).")
            },
            ["query"]
        )
    };

    static quick = true;

    static sourceType = KnowledgeSourceTypes.wiki;

    static resultFields = ["results"];
    static sourceField = "url";

    static maxCalls = 3;

    static defaultLimit = 5;
    static maxLimit = 8;

    static lookupArticleChars = 3000;
    static lookupSpec = Object.freeze({ order: 1 });

    getStatus(args) {
        return `Searching ${this.getSource().name} for "${this.formatArg(args.query)}"`;
    }

    async execute(args, session) {
        const query = this.requireString(args, "query");

        const source = this.getSource();

        const language = source.getLanguage(args.language),
            limit = this.getLimit(args);

        const results = await source.search(query, { language, limit, timeout: session.toolTimeout() });
        return { query, language, results };
    }

    async preLookup(subject, session) {
        const [rawWikipedia] = await session.runToolCalls([{ name: this.name, args: { query: subject } }]),
            wikipedia = AICallLedger.unwrap(rawWikipedia),
            top = Util.first(wikipedia.results ?? []);

        let article = null;

        if (typeof top !== "undefined" && getClient().aiManager.tools.get(ReadWikiTool.info.name, session) !== null) {
            [article] = await session.runToolCalls([
                {
                    name: ReadWikiTool.info.name,
                    args: { title: top.title, maxChars: SearchWikiTool.lookupArticleChars }
                }
            ]);
        }

        return { wikipedia, article };
    }
}

export default SearchWikiTool;
