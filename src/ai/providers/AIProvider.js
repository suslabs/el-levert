import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import { httpStatusCodes, isServerErrorStatus } from "../../util/misc/HttpStatusCodes.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import AIError from "../../errors/AIError.js";

class AIProvider {
    static defaultFallbackStatuses = new Set([
        httpStatusCodes.NOT_FOUND,
        httpStatusCodes.TOO_MANY_REQUESTS,
        httpStatusCodes.PAYMENT_REQUIRED,
        httpStatusCodes.REQUEST_TIMEOUT
    ]);

    static getOptions(config) {
        return {
            endpoint: config.endpoints[this.$name],
            thinkingLevel: config.thinkingLevel
        };
    }

    static createUsage(tokens = 0, cached = 0, reasoning = 0) {
        return {
            tokens: tokens ?? 0,
            cached: cached ?? 0,
            reasoning: reasoning ?? 0
        };
    }

    static parseStreamEvent(event) {
        let data;

        try {
            data = JSON.parse(event);
        } catch (err) {
            throw new AIError("AI provider returned malformed stream data", { err });
        }

        if (!TypeTester.isObject(data)) {
            throw new AIError("AI provider returned malformed stream data");
        }

        return data;
    }

    constructor(http, keys, options) {
        const compName = this.constructor.$name;

        if (!Util.nonemptyString(compName)) {
            throw new AIError("AI provider must have a name");
        } else if (typeof this.buildRequest !== "function") {
            throw new AIError("Child class must have a buildRequest function");
        } else if (typeof this.parseResponse !== "function") {
            throw new AIError("Child class must have a parseResponse function");
        } else if (typeof this.readStream !== "function") {
            throw new AIError("Child class must have a readStream function");
        }

        options = ObjectUtil.guaranteeObject(options);

        const thinkingLevel = options.thinkingLevel ?? null,
            toolThinkingLevel = options.toolThinkingLevel ?? thinkingLevel;

        this.http = http;
        this.keys = keys;

        this.endpoint = options.endpoint;
        this.thinkingLevel = thinkingLevel;
        this.toolThinkingLevel = toolThinkingLevel;
    }

    get name() {
        return this.constructor.$name;
    }

    getThinkingLevel(toolStep) {
        return toolStep ? this.toolThinkingLevel : this.thinkingLevel;
    }

    getQuotaKeys(model, keyIdx) {
        return [`${this.name}#${keyIdx}`, `${this.name}:${model}#${keyIdx}`];
    }

    getQuotaKey(res, model, keyIdx) {
        if (res?.status === httpStatusCodes.PAYMENT_REQUIRED) {
            return `${this.name}#${keyIdx}`;
        }

        return `${this.name}:${model}#${keyIdx}`;
    }

    getErrorMessage(res) {
        return String(res?.data?.error?.message ?? res?.statusText ?? "");
    }

    getUnblockDelay(res) {
        return HTTPUtil.parseRetryAfter(res?.headers?.["retry-after"]);
    }

    isThinkingError() {
        return false;
    }

    canFallback(res) {
        const status = res?.status;
        return (
            AIProvider.defaultFallbackStatuses.has(status) ||
            status === httpStatusCodes.UNAUTHORIZED ||
            status === httpStatusCodes.FORBIDDEN ||
            isServerErrorStatus(status)
        );
    }
}

export default AIProvider;
