import QuestbookHttpClient from "./QuestbookHttpClient.js";
import QuestbookParser from "../../parsers/questbook/QuestbookParser.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class BetterQuestingSource {
    constructor(urls) {
        this.urls = ObjectUtil.guaranteeObject(urls);
    }

    async fetch(http, timeout) {
        const client = new QuestbookHttpClient(http, timeout);

        const books = new Map();

        for (const [mode, url] of Object.entries(this.urls)) {
            const raw = await client.get(url),
                parsed = QuestbookParser.parse(raw);

            books.set(mode, parsed);
        }

        return books;
    }
}

export default BetterQuestingSource;
