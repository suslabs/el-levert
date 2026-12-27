import { setMaxListeners } from "node:events";

import QuestbookHttpClient from "./QuestbookHttpClient.js";
import QuestbookParser from "../../parsers/questbook/QuestbookParser.js";

import PackModes from "../../structures/PackModes.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import AbortContext from "../../util/misc/AbortContext.js";

import ModpackError from "../../errors/ModpackError.js";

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
        const parentSignal = AbortContext.getSignal();
        parentSignal?.throwIfAborted();

        const client = new QuestbookHttpClient(http, timeout),
            paths = await this._listFiles(client);

        const aborter = new AbortController(),
            onAbort = () => aborter.abort(parentSignal.reason);

        setMaxListeners(2 * BetterQuestingFolderSource.batchSize + 1, aborter.signal);
        parentSignal?.addEventListener("abort", onAbort, { once: true });

        try {
            const [lang, lines, quests] = await Promise.all([
                client.get(`${this.fileBase}/${this.lang}`, "text", aborter.signal).then(QuestbookParser.parseLang),
                this._getAll(client, paths.lines, aborter.signal),
                this._getAll(client, paths.quests, aborter.signal)
            ]);

            const raw = {
                "questLines:9": BetterQuestingFolderSource._toList(
                    lines.sort((a, b) => (a["order:3"] ?? 0) - (b["order:3"] ?? 0))
                ),
                "questDatabase:9": BetterQuestingFolderSource._toList(quests)
            };

            const parsed = QuestbookParser.parse(raw, lang);
            return new Map([[PackModes.normal, parsed]]);
        } catch (err) {
            aborter.abort();
            throw err;
        } finally {
            parentSignal?.removeEventListener("abort", onAbort);
        }
    }

    static _toList(entries) {
        return Object.fromEntries(entries.map((entry, i) => [`${i}:10`, entry]));
    }

    async _listFiles(client) {
        const data = await client.get(this.treeUrl),
            { tree, truncated } = ObjectUtil.guaranteeObject(data);

        if (truncated || !Array.isArray(tree)) {
            throw new ModpackError(`Incomplete questbook file listing for ${this.repo}`);
        }

        const prefix = `${this.folder}/`,
            files = tree.filter(entry => entry.type === "blob" && entry.path.startsWith(prefix));

        const relative = files.map(entry => entry.path.slice(prefix.length)).filter(path => path.endsWith(".json"));

        return {
            lines: relative.filter(path => path.startsWith(BetterQuestingFolderSource.linesFolder)),
            quests: relative.filter(path => path.startsWith(BetterQuestingFolderSource.questsFolder))
        };
    }

    async _getAll(client, paths, signal) {
        const batches = ArrayUtil.split(paths, (_, i) => Math.floor(i / BetterQuestingFolderSource.batchSize)).filter(
            batch => !Util.empty(batch)
        );

        const results = [];

        for (const batch of batches) {
            const files = await Promise.all(
                batch.map(path => client.get(`${this.fileBase}/${this.folder}/${path}`, "json", signal))
            );

            results.push(...files);
        }

        return results;
    }
}

export default BetterQuestingFolderSource;
