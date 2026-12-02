import Manager from "../Manager.js";
import KnowledgeSourceRegistry from "../../sources/KnowledgeSourceRegistry.js";
import Sources from "../../sources/Sources.js";

import Util from "../../util/Util.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import KnowledgeSourceError from "../../errors/KnowledgeSourceError.js";

class KnowledgeManager extends Manager {
    static $name = "knowledgeManager";
    static loadPriority = 3;

    static requestTimeout = 30 * Util.durationMillis.second;

    async load() {
        const definitions = this.options.definitions ?? Sources,
            timeout = this.options.timeout ?? KnowledgeManager.requestTimeout;

        const http = HTTPUtil.createAxiosClient(this.options.http, KnowledgeSourceError);

        this.sources = new KnowledgeSourceRegistry(http, timeout);
        await this.sources.load(definitions);
    }
}

export default KnowledgeManager;
