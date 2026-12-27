import { setTimeout as delay } from "node:timers/promises";

import { AxiosError, isAxiosError } from "axios";

import Util from "../../util/Util.js";
import AbortContext from "../../util/misc/AbortContext.js";
import { httpStatusCodes, isSuccessStatus } from "../../util/misc/HttpStatusCodes.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

class QuestbookHttpClient {
    constructor(http, timeout) {
        this.http = http;
        this.timeout = timeout;
    }

    async get(url, responseType = "json", signal) {
        signal = AbortContext.getSignal(signal);
        const request = { url, method: "get", responseType, timeout: this.timeout, signal };

        for (let i = 1; ; i++) {
            try {
                const res = await this.http.request(request);
                return res.data;
            } catch (err) {
                if (i === QuestbookHttpClient._maxAttempts || !QuestbookHttpClient._canRetry(err)) {
                    throw err;
                }

                const retryAfter = HTTPUtil.parseRetryAfter(err.response?.headers["retry-after"]);

                if (retryAfter !== null && retryAfter > QuestbookHttpClient._maxDelay) {
                    throw err;
                }

                const backoff = QuestbookHttpClient._firstDelay * 2 ** (i - 1),
                    wait = Math.max(backoff, retryAfter ?? 0) + Util.random(0, backoff / 2);

                await delay(
                    Math.min(wait, QuestbookHttpClient._maxDelay),
                    undefined,
                    signal === null ? undefined : { signal }
                );
            }
        }
    }

    static _maxAttempts = 3;
    static _firstDelay = 0.25 * Util.durationMillis.second;
    static _maxDelay = 5 * Util.durationMillis.second;

    static _networkCodes = new Set(["ECONNRESET", "ECONNABORTED", "ETIMEDOUT", "EAI_AGAIN", "EPIPE"]);

    static _retryStatuses = new Set([
        httpStatusCodes.REQUEST_TIMEOUT,
        httpStatusCodes.TOO_MANY_REQUESTS,
        httpStatusCodes.INTERNAL_SERVER_ERROR,
        httpStatusCodes.BAD_GATEWAY,
        httpStatusCodes.SERVICE_UNAVAILABLE,
        httpStatusCodes.GATEWAY_TIMEOUT
    ]);

    static _canRetry(err) {
        if (!isAxiosError(err)) {
            return false;
        }

        const { code, request, response } = err;

        if (typeof response !== "undefined" && !isSuccessStatus(response.status)) {
            return this._retryStatuses.has(response.status);
        }

        return this._networkCodes.has(code) || (code === AxiosError.ERR_BAD_RESPONSE && request?.res?.aborted === true);
    }
}

export default QuestbookHttpClient;
