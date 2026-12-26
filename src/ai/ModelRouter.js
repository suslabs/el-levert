import ModelQuotas from "./ModelQuotas.js";

import { getLogger } from "../LevertClient.js";

import Util from "../util/Util.js";
import LoggerUtil from "../util/LoggerUtil.js";
import ObjectUtil from "../util/ObjectUtil.js";
import AIUtil from "../util/ai/AIUtil.js";
import FunctionUtil from "../util/misc/FunctionUtil.js";
import StreamUtil from "../util/misc/StreamUtil.js";
import { httpStatusCodes, isServerErrorStatus, isSuccessStatus } from "../util/misc/HttpStatusCodes.js";

import AIError from "../errors/AIError.js";

function combineSignals(timeoutSignal, signal, stepSignal = null) {
    const signals = [timeoutSignal, signal, stepSignal].filter(Boolean);
    return Util.single(signals) ? Util.first(signals) : AbortSignal.any(signals);
}

class ModelRouter {
    static minTimeout = Util.durationMillis.second;

    static providerSeparator = ":";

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
            reasoning: 0
        };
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

    static _isKeyRejected(status) {
        return status === httpStatusCodes.UNAUTHORIZED || status === httpStatusCodes.FORBIDDEN;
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
                signal: options.signal,
                validateStatus: () => true
            });

        if (stream && !isSuccessStatus(res.status)) {
            const text = (await StreamUtil.read(res.data)).toString();
            res.data = ObjectUtil.parseJson(text, { error: { message: text } });
        }

        return res;
    }

    async _request(spec, keyIdx, body, state, options) {
        const provider = this._getProviderFor(spec);

        let res = await this._post(spec, keyIdx, body, options);

        if (options.thinkingLevel !== null && provider.isThinkingError(res)) {
            state.noThinking.add(spec.id);
            res = await this._post(spec, keyIdx, body, { ...options, thinkingLevel: null });
        }

        if (!isSuccessStatus(res.status)) {
            return { res, out: null };
        }

        const out = options.stream
            ? await provider.readStream(res.data, options.onParts)
            : provider.parseResponse(res.data);

        return { res, out };
    }

    async _tryRequest(spec, keyIdx, body, state, options, stream, deadline) {
        const controller = new AbortController(),
            startTimer = () => {
                const timeout = Util.getRemainingTime(deadline, this.requestTimeout, ModelRouter.minTimeout);
                return timeout === -1 ? null : setTimeout(() => controller.abort(), timeout);
            };

        let timer = startTimer();

        const onParts = options.onParts,
            refreshOnParts = parts => {
                if (timer !== null) {
                    clearTimeout(timer);
                }

                timer = startTimer();

                return FunctionUtil.call(onParts, parts);
            };

        const signal = options.signal ?? null,
            stepSignal = options.stepSignal ?? null;

        const toolStep = options.toolStep ?? false,
            thinkingLevel = state.noThinking.has(spec.id)
                ? null
                : this._getProviderFor(spec).getThinkingLevel(toolStep);

        const requestOptions = {
            stream,
            thinkingLevel,
            signal: combineSignals(controller.signal, signal, stepSignal),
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
            if (timer !== null) {
                clearTimeout(timer);
            }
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

    async _requestWithKeys(spec, body, state, options, stream, deadline) {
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

            let recovered = false;

            try {
                if (Util.getRemainingTime(deadline) === 0) {
                    throw new AIError("Ran out of time");
                }

                let attempt;

                try {
                    attempt = await this._tryRequest(spec, i, body, state, options, stream, deadline);
                } catch (err) {
                    if (
                        !stream ||
                        !(err instanceof AIError) ||
                        options.signal?.aborted ||
                        err.ref?.stepAborted === true
                    ) {
                        throw err;
                    }

                    this._failMidStream(state, spec, i, stream, { message: err.message });
                    await FunctionUtil.apply(options.onRestart, options);

                    continue;
                }

                if (attempt === null) {
                    this._fail(state, spec, i, stream, "took too long to respond", {
                        status: httpStatusCodes.REQUEST_TIMEOUT
                    });
                } else {
                    const { res, out } = attempt;

                    if (out === null) {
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

                        recovered = true;
                        return out;
                    }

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
                res = await this._requestWithKeys(spec, body, state, options, stream, deadline);

            if (res === null) {
                continue;
            }

            const calls = stream || forcedTool !== null ? AIUtil.getCalls(res.parts) : [];

            if (forcedTool !== null && !calls.some(call => call.name === forcedTool)) {
                const reason = this.redactLogText(res.finishReason ?? "unknown"),
                    msg = `AI model ${spec.id} omitted required tool "${forcedTool}" (finish reason: ${reason}).`;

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
