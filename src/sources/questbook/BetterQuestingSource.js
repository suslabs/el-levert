import QuestbookParser from "../../parsers/questbook/QuestbookParser.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class BetterQuestingSource {
    constructor(urls) {
        this.urls = ObjectUtil.guaranteeObject(urls);
    }

    async fetch(http, timeout) {
        const books = new Map();

        for (const [mode, url] of Object.entries(this.urls)) {
            const res = await http.request({ url, responseType: "json", timeout });
            books.set(mode, QuestbookParser.parse(res.data));
        }

        return books;
    }
}

export default BetterQuestingSource;
