import BrowserSearch from "./BrowserSearch.js";
import DuckDuckGoSearch from "./DuckDuckGoSearch.js";
import KeenableSearch from "./KeenableSearch.js";
import TavilySearch from "./TavilySearch.js";
import AuthLoader from "../../loaders/config/AuthLoader.js";

import { getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import AbortContext from "../../util/misc/AbortContext.js";
import QuotaLimiter from "../../util/misc/QuotaLimiter.js";
import { httpStatusCodes } from "../../util/misc/HttpStatusCodes.js";
import { isAbortError, isTransientNetworkError } from "../../util/misc/NetworkErrors.js";

import AIError from "../../errors/AIError.js";

class WebSearcher {
    static keyedBackends = [KeenableSearch, TavilySearch];

    static fallbackErrors = new Set(["AIError", "AxiosError", "TimeoutError"]);
    static cooldownStatuses = new Set([
        httpStatusCodes.ACCEPTED,
        httpStatusCodes.UNAUTHORIZED,
        httpStatusCodes.FORBIDDEN,
        httpStatusCodes.TOO_MANY_REQUESTS,
        httpStatusCodes.SERVICE_UNAVAILABLE
    ]);

    static cooldownDelay = 30 * Util.durationMillis.second;
    static maxCooldownDelay = 5 * Util.durationMillis.minute;

    static readCount = 3;
    static readLength = 1500;
    static maxImages = 12;

    constructor(http, browser, pageReader, keys) {
        keys = ObjectUtil.guaranteeObject(keys);

        this.pageReader = pageReader;
        this.quotas = new QuotaLimiter(WebSearcher.cooldownDelay, WebSearcher.maxCooldownDelay);

        this._entries = [];
        this.backends = [];

        this._addKeyedBackends(http, keys);

        if (browser !== null) {
            this._addBackend(new BrowserSearch(http, browser));
        }

        this._addBackend(new DuckDuckGoSearch(http));
    }

    get available() {
        return !Util.empty(this.backends);
    }

    get imageAvailable() {
        return this.backends.some(backend => backend.constructor.supportsImages);
    }

    async search(query, limit, options) {
        return await this._runSearch(query, limit, options, false);
    }

    async searchImages(query, limit, options) {
        return await this._runSearch(query, limit, options, true);
    }

    destroy() {
        this.quotas.destroy();
    }

    static _canFallBack(err) {
        if (isAbortError(err) || isTransientNetworkError(err)) {
            return true;
        }

        return this.fallbackErrors.has(err.name);
    }

    static _getFailureInfo(err) {
        let status = err.ref?.status ?? err.response?.status ?? null;

        if (status === null && typeof err.ref === "number") {
            status = err.ref;
        }

        const retryDelay = err.ref?.retryDelay ?? null;
        return { status, retryDelay };
    }

    _addBackend(backend) {
        const id = `${backend.name}:${this._entries.length}`;

        this._entries.push({ id, backend });
        this.backends.push(backend);
    }

    _addKeyedBackends(http, keys) {
        for (const Backend of WebSearcher.keyedBackends) {
            const backendKeys = keys[Backend.$name] ?? [];

            if (Util.empty(backendKeys)) {
                getLogger().error(
                    AuthLoader.formatMissingKey(`"${Backend.$name}" web search backend`, Backend.keyName)
                );

                continue;
            }

            for (const key of backendKeys) {
                this._addBackend(new Backend(http, key));
            }
        }
    }

    async _runSearch(query, limit, options, includeImages) {
        const { timeout, signal } = AbortContext.resolve(options);

        const entries = this._entries.filter(
            entry =>
                this.backends.includes(entry.backend) && (!includeImages || entry.backend.constructor.supportsImages)
        );

        if (Util.empty(entries)) {
            throw new AIError(
                includeImages
                    ? "Web image search is unavailable because no image search backend is configured"
                    : "Web search is unavailable because no search backend is configured"
            );
        }

        signal?.throwIfAborted();

        const deadline = Util.createDeadline(timeout);

        const { results, backendImages } = await this._searchBackends(entries, query, limit, deadline, {
                images: includeImages,
                signal
            }),
            remaining = Util.getRemainingTime(deadline);

        signal?.throwIfAborted();

        const pages = await Promise.all(
            results.map((result, i) =>
                this._readResult(result, i, { timeout: remaining, images: includeImages, signal })
            )
        );

        const out = {
            query,
            results: pages.map(page => page.result)
        };

        if (includeImages) {
            const images = ArrayUtil.unique([...backendImages, ...pages.flatMap(page => page.images)]).slice(
                0,
                WebSearcher.maxImages
            );

            if (!Util.empty(images)) {
                out.images = images;
            }
        }

        return out;
    }

    async _searchBackends(entries, query, limit, deadline, options) {
        const candidates = entries.filter(entry => this.quotas.canRequest(entry.id));

        if (Util.empty(candidates)) {
            throw new AIError("All web search backends are temporarily blocked or rate-limited; try again later");
        }

        const signal = AbortContext.getSignal(options.signal);

        let lastError = null;

        for (const [i, entry] of candidates.entries()) {
            signal?.throwIfAborted();

            const remaining = Util.getRemainingTime(deadline);

            if (remaining === 0 && lastError !== null) {
                break;
            }

            const timeout = remaining === -1 ? -1 : Math.max(1, Math.ceil(remaining / (candidates.length - i))),
                release = this.quotas.acquire(entry.id);

            try {
                const { results, images } = await entry.backend.search(query, limit, { ...options, timeout });

                release(true);

                if (!Util.empty(results) || (options?.images && !Util.empty(images)) || i === candidates.length - 1) {
                    return { results, backendImages: images };
                }

                getLogger().warn(`Web search on ${entry.backend.name} returned no results.`);
                lastError ??= new AIError(`Web search on ${entry.backend.name} returned no results`);
            } catch (err) {
                if (signal?.aborted) {
                    release(true);
                    throw err;
                }

                release(false);

                const { status, retryDelay } = WebSearcher._getFailureInfo(err);

                if (status !== null && WebSearcher.cooldownStatuses.has(status)) {
                    this.quotas.limit(entry.id, retryDelay);
                }

                if (!WebSearcher._canFallBack(err)) {
                    throw err;
                }

                getLogger().warn(`Web search on ${entry.backend.name} failed (${LoggerUtil.formatErrorSummary(err)}).`);
                lastError = err;
            }
        }

        throw lastError;
    }

    async _readResult(result, i, options) {
        options = ObjectUtil.guaranteeObject(options);

        const includeImages = options.images ?? false,
            callOptions = AbortContext.resolve(options);

        if (
            i >= WebSearcher.readCount ||
            callOptions.timeout === 0 ||
            this.pageReader == null ||
            callOptions.signal?.aborted
        ) {
            return { result, images: [] };
        }

        try {
            const page = await this.pageReader.read(result.url, callOptions),
                nextResult = includeImages
                    ? result
                    : { ...result, content: Util.trimString(page.text, WebSearcher.readLength) };

            return {
                result: nextResult,
                images: includeImages ? (page.images ?? []) : []
            };
        } catch (err) {
            if (callOptions.signal?.aborted || !WebSearcher._canFallBack(err)) {
                throw err;
            }

            return {
                result: includeImages ? result : { ...result, readError: err.message },
                images: []
            };
        }
    }
}

export default WebSearcher;
