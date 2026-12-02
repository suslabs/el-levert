import SourceTool from "../SourceTool.js";

import AIPhases from "../../../../structures/ai/AIPhases.js";
import KnowledgeSourceTypes from "../../../../sources/KnowledgeSourceTypes.js";

import ToolParams from "../../../../util/ai/ToolParams.js";
import AIUtil from "../../../../util/ai/AIUtil.js";

class ReadWikiTool extends SourceTool {
    static info = {
        name: "read_wikipedia",
        emoji: "📑",
        phase: AIPhases.reading,
        description: "Read a Wikipedia article from search_wikipedia as plain text. Use nextOffset to read further.",
        parameters: ToolParams.object(
            {
                title: ToolParams.string("Article title."),
                language: ToolParams.string('Wikipedia language code, e.g. "en", "de" (default "en").'),
                ...ToolParams.page()
            },
            ["title"]
        )
    };

    static quick = true;

    static sourceType = KnowledgeSourceTypes.wiki;

    getStatus(args) {
        return `Reading "${this.formatArg(args.title)}" on ${this.getSource().name}`;
    }

    async execute(args, session) {
        const title = this.requireString(args, "title");

        const source = this.getSource(),
            language = source.getLanguage(args.language);

        const article = await source.read(title, { language, timeout: session.toolTimeout() });
        return { source: article.url, title: article.title, ...AIUtil.pageText(article.text, args) };
    }
}

export default ReadWikiTool;
