import ivm from "isolated-vm";
const { ExternalCopy } = ivm;

import VMHttpAdapter from "../VMHttpAdapter.js";
import VMRequestAuth from "../VMRequestAuth.js";

import { getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import LoggerUtil from "../../../util/LoggerUtil.js";
import RateLimiter from "../../../util/misc/RateLimiter.js";
import VMUtil from "../../../util/vm/VMUtil.js";
import HTTPUtil from "../../../util/vm/HTTPUtil.js";

import VMError from "../../../errors/VMError.js";
import { VMErrors } from "../VMErrors.js";

let fakeAxios = null,
    rateLimiter = null;

function initFakeAxios(options, requestAuth = null) {
    if (fakeAxios === null) {
        options = ObjectUtil.guaranteeObject(options);

        const limit = options.maxRequests ?? -1,
            window = options.rateLimitWindow ?? Util.durationMillis.second;

        const client = HTTPUtil.createAxiosClient(options, VMError);

        if (requestAuth !== null) {
            const adapter = new VMHttpAdapter(client, requestAuth);
            client.defaults.adapter = adapter.request.bind(adapter);
        }

        fakeAxios = client;
        rateLimiter = new RateLimiter(limit, window);
    }

    return fakeAxios;
}

function resetFakeAxios() {
    HTTPUtil.destroyAxiosClient(fakeAxios);
    fakeAxios = null;

    rateLimiter?.destroy();
    rateLimiter = null;
}

const FakeHTTP = Object.freeze({
    get client() {
        return fakeAxios;
    },

    get rateLimiter() {
        return rateLimiter;
    },

    resetContext: context => {
        if (context == null || rateLimiter === null) {
            return;
        }

        rateLimiter.reset(context.rootContext);
    },

    request: async (context, data) => {
        if (fakeAxios === null) {
            throw new VMError("HTTP client is not initialized");
        }

        const rootContext = context.rootContext;
        const abortSignal = context.abortSignal;

        if (abortSignal.aborted) {
            throw new VMError(VMErrors.timeout.out);
        }

        if (context.timeRemaining <= 0) {
            throw new VMError(VMErrors.timeout.out);
        }

        if (!rateLimiter.check(rootContext)) {
            throw new VMError("HTTP request rate limit exceeded");
        }

        const reqConfig = VMUtil.makeRequestConfig(data, context);

        if (typeof context.requestIdentity !== "undefined") {
            reqConfig.requestIdentity = context.requestIdentity;
        }

        if (typeof reqConfig.headers !== "undefined") {
            reqConfig.headers = VMRequestAuth.stripHeaders(reqConfig.headers);
        }

        let res = null,
            reqErr = null;

        try {
            res = await fakeAxios.request(reqConfig);
        } catch (err) {
            if (err.name === "VMError") {
                throw err;
            }

            if (abortSignal.aborted) {
                throw new VMError(VMErrors.timeout.out);
            }

            const axiosError = TypeTester.className(err) === "AxiosError" || err.response != null,
                msg = axiosError ? "Axios request error:" : "Script request error:";

            reqErr = err;

            if (axiosError) {
                res = err.response;
            }

            getLogger().error(msg, LoggerUtil.formatErrorSummary(err));
        }

        const resData = VMUtil.getResponseData(res, reqErr, reqConfig, VMError);
        return new ExternalCopy(resData).copyInto({ release: true });
    }
});

export { FakeHTTP, initFakeAxios, resetFakeAxios };
