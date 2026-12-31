import Manager from "../Manager.js";
import KnowledgeSourceRegistry from "../../sources/KnowledgeSourceRegistry.js";
import Sources from "../../sources/Sources.js";

import Util from "../../util/Util.js";
import AbortContext from "../../util/misc/AbortContext.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import KnowledgeSourceError from "../../errors/KnowledgeSourceError.js";

class KnowledgeManager extends Manager {
    static $name = "knowledgeManager";
    static loadPriority = 3;

    static requestTimeout = 30 * Util.durationMillis.second;

    constructor(enabled, options) {
        super(enabled, options);

        this.http = null;
        this.sources = null;
    }

    async load() {
        if (this.http !== null) {
            this.unload();
        }

        const definitions = this.options.definitions ?? Sources,
            timeout = this.options.timeout ?? KnowledgeManager.requestTimeout;

        const http = HTTPUtil.createAxiosClient(this.options.http, KnowledgeSourceError);
        http.interceptors.request.use(reqConfig => HTTPUtil.applyRequestDefaults(reqConfig, AbortContext.get()));
        this.http = http;

        try {
            this.sources = new KnowledgeSourceRegistry(http, timeout);
            await this.sources.load(definitions);
        } catch (err) {
            this.unload();
            throw err;
        }
    }

    unload() {
        HTTPUtil.destroyAxiosClient(this.http);
        this.http = null;
        this.sources = null;
    }
}

export default KnowledgeManager;
