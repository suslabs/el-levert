import QuestbookParser from "../../parsers/questbook/QuestbookParser.js";

import PackModes from "../../structures/PackModes.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

class BetterQuestingFolderSource {
    static apiBase = "https://api.github.com/repos";
    static rawBase = "https://raw.githubusercontent.com";

    static batchSize = 32;

    static linesFolder = "QuestLines/";
    static questsFolder = "Quests/";

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const apiBase = options.apiBase ?? BetterQuestingFolderSource.apiBase,
            rawBase = options.rawBase ?? BetterQuestingFolderSource.rawBase;

        this.repo = options.repo;
        this.branch = options.branch;
        this.folder = options.folder.replace(/\/+$/, "");
        this.lang = options.lang;

        this.treeUrl = `${apiBase}/${this.repo}/git/trees/${this.branch}?recursive=1`;
        this.fileBase = `${rawBase}/${this.repo}/${this.branch}`;
    }

    async fetch(http, timeout) {
        const paths = await this._listFiles(http, timeout);

        const [lang, lines, quests] = await Promise.all([
            this._get(http, this.lang, "text", timeout).then(QuestbookParser.parseLang),
            this._getAll(http, paths.lines, timeout),
            this._getAll(http, paths.quests, timeout)
        ]);

        const raw = {
            "questLines:9": BetterQuestingFolderSource._toList(
                lines.sort((a, b) => (a["order:3"] ?? 0) - (b["order:3"] ?? 0))
            ),
            "questDatabase:9": BetterQuestingFolderSource._toList(quests)
        };

        return new Map([[PackModes.normal, QuestbookParser.parse(raw, lang)]]);
    }

    static _toList(entries) {
        return Object.fromEntries(entries.map((entry, i) => [`${i}:10`, entry]));
    }

    async _listFiles(http, timeout) {
        const res = await http.request({ url: this.treeUrl, responseType: "json", timeout });

        const prefix = `${this.folder}/`,
            files = res.data.tree.filter(entry => entry.type === "blob" && entry.path.startsWith(prefix));

        const relative = files.map(entry => entry.path.slice(prefix.length)).filter(path => path.endsWith(".json"));

        return {
            lines: relative.filter(path => path.startsWith(BetterQuestingFolderSource.linesFolder)),
            quests: relative.filter(path => path.startsWith(BetterQuestingFolderSource.questsFolder))
        };
    }

    async _getAll(http, paths, timeout) {
        const batches = ArrayUtil.split(paths, (_, i) => Math.floor(i / BetterQuestingFolderSource.batchSize)).filter(
            batch => !Util.empty(batch)
        );

        const results = [];

        for (const batch of batches) {
            results.push(
                ...(await Promise.all(batch.map(path => this._get(http, `${this.folder}/${path}`, "json", timeout))))
            );
        }

        return results;
    }

    async _get(http, path, responseType, timeout) {
        const res = await http.request({ url: `${this.fileBase}/${path}`, responseType, timeout });
        return res.data;
    }
}

export default BetterQuestingFolderSource;
