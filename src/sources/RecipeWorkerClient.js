import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import TypeTester from "../util/TypeTester.js";
import AbortContext from "../util/misc/AbortContext.js";
import HTMLUtil from "../util/misc/HTMLUtil.js";
import { isSuccessStatus } from "../util/misc/HttpStatusCodes.js";
import HTTPUtil from "../util/vm/HTTPUtil.js";

import ModpackError from "../errors/ModpackError.js";

class RecipeWorkerClient {
    static cardTimeout = 11;

    static notFoundError = "not found";

    constructor(http, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.http = http;

        this.searchUrls = options.searchUrls;
        this.shotUrl = options.shotUrl;
        this.siteUrl = options.siteUrl;

        this.cardTimeout = (options.cardTimeout ?? RecipeWorkerClient.cardTimeout) * Util.durationMillis.second;
    }

    async search(query, mode, options) {
        options = ObjectUtil.guaranteeObject(options);

        const uses = options.uses ?? false,
            callOptions = AbortContext.resolve(options);

        const params = { q: query, mode };

        if (uses) {
            params.uses = 1;
        }

        for (const url of this.searchUrls) {
            callOptions.signal?.throwIfAborted();
            const data = await this._fetchSearch(url, params, callOptions);

            if (data !== null) {
                return data;
            }
        }

        throw new ModpackError("The recipe search is unavailable right now");
    }

    async renderCard(itemId, idx, mode, options) {
        options = ObjectUtil.guaranteeObject(options);

        const machine = options.machine ?? null,
            theme = options.theme ?? null,
            use = options.use ?? null;

        const callOptions = AbortContext.resolve(options);
        callOptions.timeout ??= this.cardTimeout;

        const params = {
            item: itemId,
            mode,
            r: idx + 1,
            format: "json"
        };

        if (use !== null) {
            Object.assign(params, { view: "uses", type: use.t, out: HTMLUtil.stripTags(use.n), eu: use.e, dur: use.d });
        } else if (machine !== null) {
            params.type = machine;
        }

        if (theme !== null) {
            params.theme = theme;
        }

        const res = await this.http.request({
            url: this.shotUrl,
            params,
            responseType: "json",
            ...callOptions
        });

        if (HTTPUtil.getHost(res.data?.abs) === null) {
            throw new ModpackError("Couldn't render the recipe card");
        }

        return res.data.abs;
    }

    getItemUrl(itemId) {
        return `${this.siteUrl}/?item=${encodeURIComponent(itemId)}`;
    }

    async _fetchSearch(url, params, options) {
        const callOptions = AbortContext.resolve(options);

        try {
            const res = await this.http.request({
                url,
                params,
                responseType: "json",
                ...callOptions,
                validateStatus: () => true
            });

            return isSuccessStatus(res.status) && TypeTester.isPlainObject(res.data) ? res.data : null;
        } catch (err) {
            if (callOptions.signal?.aborted) {
                throw err;
            }

            return null;
        }
    }
}

export default RecipeWorkerClient;
