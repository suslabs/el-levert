import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import { isSuccessStatus } from "../../util/misc/HttpStatusCodes.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import AIError from "../../errors/AIError.js";

class SearchBackend {
    static keyName = null;
    static supportsImages = false;

    static maxSnippetLength = 300;

    constructor(http, browser) {
        if (!Util.nonemptyString(this.name)) {
            throw new AIError("Search backend must have a name");
        }

        FunctionUtil.requireFunction(this.search, AIError, "Child class must have a search function");

        this.http = http;
        this.browser = browser;
    }

    get name() {
        return ObjectUtil.resolveName(this.constructor);
    }

    formatResult(title, url, snippet) {
        title = String(title ?? "").trim();
        snippet = String(snippet ?? "").trim();

        return { title, url, snippet: Util.trimString(snippet, this.constructor.maxSnippetLength) };
    }

    formatResponse(results, images = []) {
        return { results, images };
    }

    async request(config) {
        config = ObjectUtil.guaranteeObject(config);

        const res = await this.http.request({
            ...config,
            validateStatus: () => true
        });

        if (!isSuccessStatus(res.status)) {
            throw new AIError(`HTTP ${res.status}`, {
                status: res.status,
                retryDelay: HTTPUtil.parseRetryAfter(res.headers?.["retry-after"])
            });
        }

        return res;
    }

    filterResults(results, limit) {
        return ArrayUtil.guaranteeArray(results)
            .filter(result => typeof result?.url === "string")
            .map(result => ({ ...result, url: result.url.trim() }))
            .filter(result => HTTPUtil.getHost(result.url) !== null)
            .slice(0, limit);
    }

    filterImages(images) {
        const urls = ArrayUtil.guaranteeArray(images)
            .map(entry => {
                const url = typeof entry === "string" ? entry : entry?.url;
                return typeof url === "string" ? url.trim() : null;
            })
            .filter(url => url !== null && HTTPUtil.getHost(url) !== null);

        return ArrayUtil.unique(urls);
    }

    async postSearch(url, headers, data, options) {
        const { timeout, signal } = ObjectUtil.guaranteeObject(options);

        const res = await this.request({
            url,
            method: "post",
            headers,
            data,
            responseType: "json",
            maxRedirects: 0,
            timeout,
            signal
        });

        return {
            results: this.filterResults(res.data?.results, data.max_results),
            images: this.filterImages(res.data?.images)
        };
    }
}

export default SearchBackend;
