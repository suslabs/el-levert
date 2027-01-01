import ModelQuotas from "./ModelQuotas.js";

import { getLogger } from "../LevertClient.js";

import Util from "../util/Util.js";
import ArrayUtil from "../util/ArrayUtil.js";
import LoggerUtil from "../util/LoggerUtil.js";
import ObjectUtil from "../util/ObjectUtil.js";
import AIUtil from "../util/ai/AIUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";
import StreamUtil from "../util/misc/StreamUtil.js";
import { httpStatusCodes, isServerErrorStatus, isSuccessStatus } from "../util/misc/HttpStatusCodes.js";

import AIError from "../errors/AIError.js";

class ModelRouter {
    static minTimeout = Util.durationMillis.second;
    static maxTraceEntries = 40;

    static providerSeparator = ":";

    static recordTrace(state, entry) {
        if (state.trace.length >= ModelRouter.maxTraceEntries) {
            state.trace.shift();
        }

        state.trace.push(entry);
    }

    static parseModel(id, providerNames, defaultProvider) {
        const [prefix, ...rest] = id.split(ModelRouter.providerSeparator);

        if (providerNames.includes(prefix) && !Util.empty(rest)) {
            return { id, provider: prefix, name: rest.join(ModelRouter.providerSeparator) };
        }

        return { id, provider: defaultProvider, name: id };
    }

    constructor(http, providers, models, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.http = http;

        this.providers = providers;
        this.models = models;

        this.requestTimeout = Util.normalizeLimit(options.requestTimeout);
        this.redactLogText = options.redactLogText ?? LoggerUtil.redactText;

        this.quotas = new ModelQuotas(options.modelCooldown ?? 0, options.maxModelCooldown ?? -1);
        this.rejectedKeys = new Map();
        this.noThinkingModels = new Set();
    }

    get endpoints() {
        return Array.from(this.providers.values(), provider => provider.endpoint);
    }

    destroy() {
        this.quotas.destroy();
    }

    createState() {
        return {
            modelIdx: 0,
            failed: new Set(),
            lastStatus: null,
            models: [],
            noThinking: new Set(),

            tokens: 0,
            reasoning: 0,
            trace: []
        };
    }

    getStatus(now = Date.now()) {
        const rows = [];

        for (const spec of this.models) {
            const provider = this._getProviderFor(spec),
                thinkingDisabled = this.noThinkingModels.has(spec.id);

            for (let i = 0; i < provider.keys.length; i++) {
                const rejectedStatus = this.rejectedKeys.get(ModelRouter._getProviderKeyId(spec.provider, i)) ?? null;

                let probing = false,
                    strictest = null;

                for (const scope of provider.getQuotaKeys(spec.name, i)) {
                    const entry = this.quotas.getState(scope, now);

                    if (entry === null) {
                        continue;
                    }

                    if (entry.probing) {
                        probing = true;
                    }

                    if (entry.until > now && (strictest === null || entry.until > strictest.until)) {
                        strictest = { scope, ...entry };
                    }
                }

                let state;

                if (rejectedStatus !== null) {
                    state = "rejected";
                } else if (probing) {
                    state = "probing";
                } else if (strictest !== null) {
                    state = "cooldown";
                } else {
                    state = "ready";
                }

                rows.push({
                    model: spec.id,
                    provider: spec.provider,
                    key: i + 1,
                    state,
                    rejectedStatus,
                    scope: strictest?.scope ?? null,
                    status: strictest?.status ?? null,
                    stream: strictest?.stream ?? false,
                    hits: strictest?.hits ?? 0,
                    remainingMs: strictest === null ? 0 : Util.getRemainingTime(strictest.until, -1, null, now),
                    probing,
                    thinkingDisabled
                });
            }
        }

        return rows;
    }

    getModel(state) {
        return this._getSpec(state)?.id ?? null;
    }

    async generate(body, state, options) {
        options = ObjectUtil.guaranteeObject(options);

        const forcedTool = AIUtil.getForcedTool(body);
        return await this._send(body, state, options, { stream: false, forcedTool });
    }

    async stream(body, state, options) {
        options = ObjectUtil.guaranteeObject(options);

        const forcedTool = AIUtil.getForcedTool(body),
            mode = { stream: true, forcedTool };

        const requestOptions = forcedTool === null ? options : { ...options, onParts: null, onRestart: null },
            res = await this._send(body, state, requestOptions, mode);

        const { parts, calls, finishReason, providerData } = res,
            result = { parts, calls, finishReason };

        if (forcedTool !== null) {
            await FunctionUtil.call(options.onParts, parts);
        }

        if (typeof providerData === "undefined") {
            return result;
        }

        const { provider, name: model } = this._getSpec(state),
            providerContext = { provider, model, data: providerData };

        return { ...result, providerContext };
    }

    static _timeoutErrors = new Set(["CanceledError", "AbortError"]);
    static _transientNetworkCodes = new Set([
        "ECONNRESET",
        "ETIMEDOUT",
        "EPIPE",
        "ECONNABORTED",
        "ENOTFOUND",
        "EAI_AGAIN",
        "ECONNREFUSED",
        "ERR_STREAM_PREMATURE_CLOSE"
    ]);

    static _isTransientError(err) {
        return (
            this._transientNetworkCodes.has(err?.code) ||
            (err?.name === "AxiosError" && typeof err.response === "undefined")
        );
    }

    static _isKeyRejected(status) {
        return [httpStatusCodes.UNAUTHORIZED, httpStatusCodes.FORBIDDEN].includes(status);
    }

    static _canCoolDown(status) {
        return (
            status === httpStatusCodes.TOO_MANY_REQUESTS ||
            status === httpStatusCodes.PAYMENT_REQUIRED ||
            status === httpStatusCodes.REQUEST_TIMEOUT ||
            isServerErrorStatus(status)
        );
    }

    static _getProviderKeyId(provider, keyIdx) {
        return `${provider}#${keyIdx}`;
    }

    static _getKeyId(spec, keyIdx) {
        return `${spec.provider}:${spec.name}#${keyIdx}`;
    }

    static _addUsage(state, model, usage) {
        state.tokens += usage.tokens;
        state.reasoning += usage.reasoning;

        getLogger().debug(
            `AI request to ${model} used ${Util.formatNumber(usage.tokens)} tokens (${Util.formatNumber(usage.cached)} cached).`
        );
    }

    _getSpec(state) {
        return this.models[state.modelIdx] ?? null;
    }

    _getProviderFor(spec) {
        return this.providers.get(spec.provider);
    }

    async _post(spec, keyIdx, body, options) {
        const provider = this._getProviderFor(spec);

        const stream = options.stream;

        const request = provider.buildRequest(spec.name, provider.keys[keyIdx], body, options),
            res = await this.http.request({
                ...request,
                method: "post",
                responseType: stream ? "stream" : "json",
                timeout: -1,
                signal: options.signal,
                validateStatus: () => true
            });

        if (stream && !isSuccessStatus(res.status)) {
            const text = (await StreamUtil.read(res.data, Infinity, options.signal)).toString();
            res.data = ObjectUtil.parseJson(text, { error: { message: text } });
        }

        return res;
    }

    async _request(spec, keyIdx, body, state, options) {
        const provider = this._getProviderFor(spec);

        let res = await this._post(spec, keyIdx, body, options),
            thinkingFallback = false;

        if (options.thinkingLevel !== null && provider.isThinkingError(res)) {
            state.noThinking.add(spec.id);
            this.noThinkingModels.add(spec.id);
            thinkingFallback = true;

            res = await this._post(spec, keyIdx, body, { ...options, thinkingLevel: null });
        }

        if (!isSuccessStatus(res.status)) {
            return { res, out: null, thinkingFallback };
        }

        const out = options.stream
            ? await provider.readStream(res.data, options.onParts, options.signal)
            : provider.parseResponse(res.data);

        return { res, out, thinkingFallback };
    }

    async _tryRequest(spec, keyIdx, body, state, options, stream, deadline) {
        const controller = new AbortController();

        const signal = options.signal ?? null,
            stepSignal = options.stepSignal ?? null;

        const requestSignal = AbortSignal.any(ArrayUtil.compact([controller.signal, signal, stepSignal]));

        const startTimer = () => {
            const timeout = Util.getRemainingTime(deadline, this.requestTimeout, ModelRouter.minTimeout);
            return timeout === -1 ? null : setTimeout(() => controller.abort(), timeout);
        };

        let timer = startTimer();

        const clearTimer = () => {
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
        };

        const onParts = options.onParts;

        const refreshOnParts = parts => {
            clearTimer();

            if (!requestSignal.aborted) {
                timer = startTimer();
            }

            return FunctionUtil.call(onParts, parts);
        };

        const toolStep = options.toolStep ?? false;

        let thinkingLevel;

        if (state.noThinking.has(spec.id)) {
            thinkingLevel = null;
        } else if (typeof options.thinkingLevel !== "undefined") {
            thinkingLevel = options.thinkingLevel;
        } else {
            thinkingLevel = this._getProviderFor(spec).getThinkingLevel(toolStep);
        }

        const requestOptions = {
            stream,
            thinkingLevel,
            signal: requestSignal,
            onParts: refreshOnParts
        };

        try {
            return await this._request(spec, keyIdx, body, state, requestOptions);
        } catch (err) {
            if (signal?.aborted) {
                throw new AIError("Answer cancelled");
            } else if (stepSignal?.aborted) {
                throw new AIError("Answer requested now", { stepAborted: true });
            } else if (controller.signal.aborted || ModelRouter._timeoutErrors.has(err.name)) {
                return null;
            }

            throw err;
        } finally {
            clearTimer();
        }
    }

    _fail(state, spec, keyIdx, stream, reason, res = null) {
        const status = res?.status ?? null;
        state.lastStatus = status;

        const msg = res?.data?.error?.message,
            note = Util.nonemptyString(msg) ? `: ${this.redactLogText(msg)}` : "";

        if (ModelRouter._isKeyRejected(status)) {
            this.rejectedKeys.set(ModelRouter._getProviderKeyId(spec.provider, keyIdx), status);

            getLogger().error(
                `AI key ${keyIdx + 1} for ${spec.provider} was rejected (HTTP ${status}${note}). Skipping it until the bot restarts.`
            );

            return;
        }

        const keyId = ModelRouter._getKeyId(spec, keyIdx);
        state.failed.add(keyId);

        if (!ModelRouter._canCoolDown(status)) {
            getLogger().warn(`AI model ${spec.id} ${reason} on key ${keyIdx + 1}${note}. Trying the next one.`);
            return;
        }

        const provider = this._getProviderFor(spec),
            quotaId = provider.getQuotaKey(res, spec.name, keyIdx);

        const retryDelay = provider.getUnblockDelay(res),
            delay = this.quotas.limit(quotaId, retryDelay, status, stream);

        const detail = status === httpStatusCodes.TOO_MANY_REQUESTS ? "hit its usage limit" : reason;

        getLogger().warn(
            `AI model ${spec.id} ${detail} on key ${keyIdx + 1}${note}. Cooling down for ${Util.shortDuration(delay)}.`
        );
    }

    _failMidStream(state, spec, keyIdx, stream, error) {
        if (error == null) {
            this._fail(state, spec, keyIdx, stream, "stopped mid-answer", null);
            return;
        }

        const status = typeof error.code === "number" ? error.code : null,
            failure = { status, data: { error } };

        this._fail(state, spec, keyIdx, stream, "stopped mid-answer", failure);
    }

    async _requestWithKeys(spec, body, state, options, stream, deadline, forcedTool = null) {
        const provider = this._getProviderFor(spec);

        for (let i = 0; i < provider.keys.length; i++) {
            const keyId = ModelRouter._getKeyId(spec, i),
                scopes = provider.getQuotaKeys(spec.name, i);

            if (state.failed.has(keyId) || this.rejectedKeys.has(ModelRouter._getProviderKeyId(spec.provider, i))) {
                continue;
            }

            const release = this.quotas.acquireAll(scopes);

            if (release === null) {
                continue;
            }

            const attemptStart = Date.now();

            const recordAttempt = fields =>
                ModelRouter.recordTrace(state, {
                    kind: "model",
                    model: spec.id,
                    key: i + 1,
                    stream,
                    forcedTool,
                    outcome: "error",
                    status: null,
                    reason: null,
                    elapsedMs: Date.now() - attemptStart,
                    tokens: 0,
                    reasoning: 0,
                    thinkingFallback: false,
                    ...fields
                });

            let recovered = false;

            try {
                if (Util.getRemainingTime(deadline) === 0) {
                    throw new AIError("Ran out of time");
                }

                let attempt;

                try {
                    attempt = await this._tryRequest(spec, i, body, state, options, stream, deadline);
                } catch (err) {
                    if (options.signal?.aborted) {
                        recordAttempt({ outcome: "cancelled" });
                        throw err;
                    } else if (err.ref?.stepAborted) {
                        recordAttempt({ outcome: "step_aborted" });
                        throw err;
                    } else if (ModelRouter._isTransientError(err)) {
                        recordAttempt({ outcome: "network_error", reason: this.redactLogText(err.message) });
                        this._fail(state, spec, i, stream, `lost connection (${err.code ?? err.name})`, null);

                        if (stream) {
                            await FunctionUtil.apply(options.onRestart, options);
                        }

                        continue;
                    } else if (!stream || err.name !== "AIError") {
                        recordAttempt({ outcome: "error", reason: this.redactLogText(err.message) });
                        throw err;
                    }

                    recordAttempt({ outcome: "stream_error", reason: this.redactLogText(err.message) });
                    this._failMidStream(state, spec, i, stream, { message: err.message });
                    await FunctionUtil.apply(options.onRestart, options);

                    continue;
                }

                if (attempt === null) {
                    recordAttempt({ outcome: "timeout", status: httpStatusCodes.REQUEST_TIMEOUT });
                    this._fail(state, spec, i, stream, "took too long to respond", {
                        status: httpStatusCodes.REQUEST_TIMEOUT
                    });
                } else {
                    const { res, out, thinkingFallback } = attempt;

                    if (out === null) {
                        recordAttempt({
                            outcome: "http_error",
                            status: res.status,
                            reason: this.redactLogText(provider.getErrorMessage(res)),
                            thinkingFallback
                        });

                        if (!provider.canFallback(res)) {
                            throw this._createError(spec, res);
                        }

                        this._fail(state, spec, i, stream, `is unavailable (HTTP ${res.status})`, res);
                        continue;
                    }

                    ModelRouter._addUsage(state, spec.id, out.usage);

                    if (!stream || out.finishReason !== null) {
                        if (!state.models.includes(spec.id)) {
                            state.models.push(spec.id);
                        }

                        recordAttempt({
                            outcome: "ok",
                            status: res.status,
                            tokens: out.usage.tokens,
                            reasoning: out.usage.reasoning,
                            thinkingFallback
                        });

                        recovered = true;
                        return out;
                    }

                    recordAttempt({
                        outcome: "stream_error",
                        status: typeof out.error?.code === "number" ? out.error.code : null,
                        reason: this.redactLogText(out.error?.message ?? "stopped mid-answer"),
                        thinkingFallback
                    });
                    this._failMidStream(state, spec, i, stream, out.error);
                }

                if (stream) {
                    await FunctionUtil.apply(options.onRestart, options);
                }
            } finally {
                release(recovered, stream);
            }
        }

        return null;
    }

    _createError(spec, res) {
        const provider = this._getProviderFor(spec),
            msg = this.redactLogText(provider.getErrorMessage(res));

        return new AIError(`${spec.id}: HTTP ${res.status} ${msg}`.trim(), {
            model: spec.id,
            status: res.status
        });
    }

    _getRetryInfo(state) {
        let soonest = null,
            rejectedStatus = null;

        for (const spec of this.models) {
            const provider = this._getProviderFor(spec);

            for (const [i] of provider.keys.entries()) {
                const rejected = this.rejectedKeys.get(ModelRouter._getProviderKeyId(spec.provider, i));

                if (typeof rejected !== "undefined") {
                    rejectedStatus ??= rejected;
                    continue;
                }

                const limit = this.quotas.getStrictestActive(provider.getQuotaKeys(spec.name, i));

                if (limit === null) {
                    const status = ModelRouter._isKeyRejected(state.lastStatus) ? null : state.lastStatus;
                    return { status, retryIn: 0 };
                } else if (soonest === null || limit.until < soonest.until) {
                    soonest = limit;
                }
            }
        }

        if (soonest === null) {
            return { status: rejectedStatus, retryIn: 0 };
        }

        return { status: soonest.status, retryIn: Util.getRemainingTime(soonest.until) };
    }

    async _send(body, state, options, mode) {
        const { stream, forcedTool } = mode;

        const deadline = Util.createDeadline(options.timeLeft);

        const startIdx = state.modelIdx;

        let missedRequired = false;

        for (; state.modelIdx < this.models.length; state.modelIdx++) {
            const spec = this.models[state.modelIdx],
                res = await this._requestWithKeys(spec, body, state, options, stream, deadline, forcedTool);

            if (res === null) {
                continue;
            }

            const calls = stream || forcedTool !== null ? AIUtil.getCalls(res.parts) : [];

            if (forcedTool !== null && !calls.some(call => call.name === forcedTool)) {
                const reason = this.redactLogText(res.finishReason ?? "unknown"),
                    msg = `AI model ${spec.id} omitted required tool "${forcedTool}" (finish reason: ${reason}).`;

                const lastTrace = Util.last(state.trace);

                if (lastTrace?.kind === "model" && lastTrace.model === spec.id) {
                    lastTrace.outcome = "omitted_tool";
                    lastTrace.reason = reason;
                }

                getLogger().warn(msg);
                missedRequired = true;

                continue;
            }

            return stream ? { ...res, calls } : res;
        }

        if (forcedTool !== null) {
            state.modelIdx = startIdx;
        }

        if (missedRequired) {
            throw new AIError(`No model returned required tool "${forcedTool}"`);
        } else {
            throw new AIError("All models are unavailable right now", this._getRetryInfo(state));
        }
    }
}

export default ModelRouter;
