import KnowledgeSource from "./KnowledgeSource.js";

import { getLogger } from "../LevertClient.js";

import LoggerUtil from "../util/LoggerUtil.js";

class KnowledgeSourceRegistry {
    constructor(http, timeout) {
        this.http = http;
        this.timeout = timeout;

        this._sources = new Map();
    }

    async load(definitions) {
        const sources = Object.entries(definitions)
            .map(([name, definition]) => new KnowledgeSource({ ...definition, name }))
            .sort((a, b) => b.priority - a.priority);

        for (const source of sources) {
            if (!this._sources.has(source.type)) {
                await this._loadSource(source);
            }
        }
    }

    get(type) {
        return this._sources.get(type) ?? null;
    }

    async _loadSource(source) {
        try {
            const backend = await source.load(this.http, this.timeout);
            this._sources.set(source.type, backend);
        } catch (err) {
            getLogger().error(`Couldn't load the ${source.name} (${LoggerUtil.formatErrorSummary(err)}).`);
        }
    }
}

export default KnowledgeSourceRegistry;
