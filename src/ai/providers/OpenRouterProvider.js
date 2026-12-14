import AIProvider from "./AIProvider.js";
import OpenRouterReasoning from "./OpenRouterReasoning.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import SSEUtil from "../../util/misc/SSEUtil.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";
import AIUtil from "../../util/ai/AIUtil.js";
import { httpStatusCodes } from "../../util/misc/HttpStatusCodes.js";

class OpenRouterProvider extends AIProvider {
    static $name = "openrouter";

    static chatPath = "chat/completions";
    static doneEvent = "[DONE]";
    static freeSuffix = ":free";

    static finishReasons = Object.freeze({
        stop: "STOP",
        tool_calls: "STOP",
        length: "MAX_TOKENS",
        content_filter: "SAFETY"
    });

    static getOptions(config) {
        return {
            ...super.getOptions(config),
            thinkingLevel: config.openrouterThinkingLevel
        };
    }

    buildRequest(model, key, body, options) {
        options = ObjectUtil.guaranteeObject(options);

        const stream = options.stream ?? false,
            thinkingLevel = options.thinkingLevel ?? null;

        const data = { ...OpenRouterProvider._toChat(body, model), model, stream };

        if (thinkingLevel !== null) {
            data.reasoning = { effort: thinkingLevel };
        }

        if (stream) {
            data.stream_options = { include_usage: true };
        }

        return {
            url: HTTPUtil.joinUrl(this.endpoint, OpenRouterProvider.chatPath),
            headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
            data
        };
    }

    parseResponse(data) {
        const message = Util.first(data.choices)?.message ?? {};

        return {
            parts: OpenRouterProvider._toParts(message.content, message.tool_calls ?? []),
            usage: OpenRouterProvider._parseUsage(data.usage)
        };
    }

    async readStream(stream, onParts) {
        const parts = [],
            calls = [];

        const reasoning = new OpenRouterReasoning();

        let usage = null;

        let finishReason = null,
            error = null;

        for await (const event of SSEUtil.readEvents(stream)) {
            if (event === OpenRouterProvider.doneEvent) {
                continue;
            }

            const data = AIProvider.parseStreamEvent(event),
                choice = Util.first(data.choices);

            usage = data.usage ?? usage;
            error = data.error ?? error;

            if (typeof choice === "undefined") {
                continue;
            }

            finishReason = choice.finish_reason ?? finishReason;

            const delta = choice.delta;

            if (delta == null) {
                continue;
            }

            const thinking = reasoning.append(delta);

            const toolDeltas = delta.tool_calls ?? [];
            OpenRouterProvider._addCallDeltas(calls, toolDeltas);

            if (Util.nonemptyString(delta.content)) {
                const textParts = [{ text: delta.content }];

                parts.push(...textParts);
                await onParts(textParts);
            } else if (thinking || !Util.empty(toolDeltas)) {
                await onParts([]);
            }
        }

        parts.push(...calls.map(OpenRouterProvider._toCallPart));

        return {
            parts,
            finishReason: error === null ? OpenRouterProvider._getFinishReason(finishReason) : null,
            error,
            usage: OpenRouterProvider._parseUsage(usage),
            providerData: Util.empty(calls) ? undefined : reasoning.getData()
        };
    }

    getQuotaKeys(model, keyIdx) {
        const keys = super.getQuotaKeys(model, keyIdx);

        if (model.endsWith(OpenRouterProvider.freeSuffix)) {
            keys.splice(1, 0, `${this.name}:free#${keyIdx}`);
        }

        return keys;
    }

    getQuotaKey(res, model, keyIdx) {
        if (res?.status === httpStatusCodes.TOO_MANY_REQUESTS && OpenRouterProvider._isFreeAccountLimit(res)) {
            return model.endsWith(OpenRouterProvider.freeSuffix)
                ? `${this.name}:free#${keyIdx}`
                : `${this.name}#${keyIdx}`;
        }

        return super.getQuotaKey(res, model, keyIdx);
    }

    getUnblockDelay(res) {
        let delay = super.getUnblockDelay(res);

        if (delay === null) {
            const metaRetryAfter = OpenRouterProvider._getMetadataHeader(res, "retry-after");

            if (metaRetryAfter != null) {
                delay = super.getUnblockDelay({ headers: { "retry-after": metaRetryAfter } });
            }
        }

        if (delay !== null || res?.status !== httpStatusCodes.TOO_MANY_REQUESTS) {
            return delay;
        }

        const reset =
            res?.headers?.["x-ratelimit-reset"] ?? OpenRouterProvider._getMetadataHeader(res, "x-ratelimit-reset");
        return OpenRouterProvider._parseRateLimitReset(reset);
    }

    isThinkingError(res) {
        return OpenRouterProvider._getBadRequestMessages(res).some(OpenRouterProvider._rejectsThinking);
    }

    canFallback(res) {
        return super.canFallback(res) || OpenRouterProvider._rejectsResponseFormat(res);
    }

    static _minEpochMs = 1e12;
    static _freeTierSourceRegex = /free[_ -]?tier/i;
    static _freeLimitMessageRegex = /free-models-per-(?:day|min)/i;

    static _thinkingParameterRegex = /\b(?:reasoning|thinking)[._ -]+(?:effort|level|parameter|config)\b/i;
    static _thinkingRegex = /\b(?:reasoning|thinking)\b/i;
    static _schemaRegex = /\b(?:response_format|json_schema|structured[_ -]?outputs?)\b/i;
    static _unsupportedRegex = /\b(?:unsupported|not supported|does not support|doesn't support)\b/i;

    static _getBadRequestMessages(res) {
        if (res?.status !== httpStatusCodes.BAD_REQUEST) {
            return [];
        }

        const raw = res.data?.error?.metadata?.raw,
            providerError = ObjectUtil.parseJson(raw, { message: raw });

        return [
            res.data?.error?.message ?? res.statusText,
            providerError?.error?.message,
            providerError?.message
        ].filter(Util.nonemptyString);
    }

    static _rejectsThinking(message) {
        return (
            OpenRouterProvider._thinkingParameterRegex.test(message) ||
            (OpenRouterProvider._thinkingRegex.test(message) && OpenRouterProvider._unsupportedRegex.test(message))
        );
    }

    static _rejectsResponseFormat(res) {
        return OpenRouterProvider._getBadRequestMessages(res).some(
            msg => OpenRouterProvider._schemaRegex.test(msg) && OpenRouterProvider._unsupportedRegex.test(msg)
        );
    }

    static _getMetadataHeader(res, name) {
        const headers = res?.data?.error?.metadata?.headers;

        if (!TypeTester.isObject(headers)) {
            return null;
        }

        const target = name.toLowerCase();
        return Object.entries(headers).find(([key]) => key.toLowerCase() === target)?.[1] ?? null;
    }

    static _getCallId(turnIdx, i) {
        return `call_${turnIdx}_${i}`;
    }

    static _toContentPart(part) {
        if (typeof part.inlineData !== "undefined") {
            const url = `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
            return { type: "image_url", image_url: { url } };
        }

        return { type: "text", text: part.text };
    }

    static _addCallDeltas(calls, deltas) {
        for (const delta of deltas) {
            const call = (calls[delta.index] ??= { id: null, name: "", args: "" });

            call.id = delta.id ?? call.id;
            call.name += delta.function?.name ?? "";
            call.args += delta.function?.arguments ?? "";
        }
    }

    static _isFreeAccountLimit(res) {
        const error = res?.data?.error,
            limitSource = error?.metadata?.limit_source ?? "";

        if (OpenRouterProvider._freeTierSourceRegex.test(limitSource)) {
            return true;
        }

        return OpenRouterProvider._freeLimitMessageRegex.test(String(error?.message ?? ""));
    }

    static _parseRateLimitReset(reset) {
        if (reset == null) {
            return null;
        }

        const str = String(reset).trim();

        if (Util.empty(str)) {
            return null;
        }

        const ts = Number(str);

        if (!Number.isFinite(ts)) {
            return null;
        }

        const resetAt = ts < OpenRouterProvider._minEpochMs ? ts * Util.durationMillis.second : ts,
            resetIn = resetAt - Date.now();

        return resetIn > 0 ? resetIn : null;
    }

    static _toAssistantMessage(content, turnIdx, model) {
        const calls = AIUtil.getCalls(content.parts),
            text = AIUtil.getText(content.parts);

        const message = { role: "assistant", content: Util.empty(text) ? null : text };

        if (!Util.empty(calls)) {
            message.tool_calls = calls.map((call, i) => ({
                id: call.id ?? OpenRouterProvider._getCallId(turnIdx, i),
                type: "function",
                function: { name: call.name, arguments: JSON.stringify(call.args) }
            }));
        }

        const context = content.providerContext;

        if (context?.provider === OpenRouterProvider.$name && context.model === model) {
            Object.assign(message, context.data);
        }

        return [message];
    }

    static _toUserMessages(content, turnIdx) {
        const responses = content.parts.filter(part => typeof part.functionResponse !== "undefined"),
            inputs = content.parts.filter(
                part => (typeof part.text === "string" && !part.thought) || typeof part.inlineData !== "undefined"
            );

        const messages = responses.map((part, i) => ({
            role: "tool",
            tool_call_id: part.functionResponse.id ?? OpenRouterProvider._getCallId(turnIdx - 1, i),
            content: JSON.stringify(part.functionResponse.response)
        }));

        if (!Util.empty(inputs)) {
            messages.push({ role: "user", content: inputs.map(OpenRouterProvider._toContentPart) });
        }

        return messages;
    }

    static _toMessages(content, turnIdx, model) {
        if (content.role === "model") {
            return OpenRouterProvider._toAssistantMessage(content, turnIdx, model);
        }

        return OpenRouterProvider._toUserMessages(content, turnIdx);
    }

    static _toChat(body, model) {
        const messages = [],
            system = AIUtil.getText(body.systemInstruction?.parts ?? []);

        if (!Util.empty(system)) {
            messages.push({ role: "system", content: system });
        }

        for (const [i, content] of body.contents.entries()) {
            messages.push(...OpenRouterProvider._toMessages(content, i, model));
        }

        const chat = { messages },
            declarations = Util.first(body.tools)?.functionDeclarations ?? [];

        if (!Util.empty(declarations)) {
            chat.tools = declarations.map(decl => ({ type: "function", function: decl }));

            const calling = body.toolConfig?.functionCallingConfig,
                forcedTool = calling?.mode === "ANY" ? Util.first(calling.allowedFunctionNames) : null;

            chat.tool_choice =
                typeof forcedTool === "string" ? { type: "function", function: { name: forcedTool } } : "auto";
        }

        const schema = body.generationConfig?.responseSchema;

        if (typeof schema !== "undefined") {
            chat.response_format = { type: "json_schema", json_schema: { name: "response", schema } };
        }

        return chat;
    }

    static _toCallPart(call) {
        const args = Util.empty(call.args) ? {} : ObjectUtil.parseJson(call.args, {}),
            functionCall = { name: call.name, args };

        if (call.id != null) {
            functionCall.id = call.id;
        }

        return { functionCall };
    }

    static _toParts(content, toolCalls) {
        return ArrayUtil.compact([
            Util.nonemptyString(content) && { text: content },
            ...toolCalls.map(call =>
                OpenRouterProvider._toCallPart({
                    id: call.id,
                    name: call.function.name,
                    args: call.function.arguments
                })
            )
        ]);
    }

    static _parseUsage(usage) {
        usage = ObjectUtil.guaranteeObject(usage);

        return AIProvider.createUsage(
            usage.total_tokens,
            usage.prompt_tokens_details?.cached_tokens,
            usage.completion_tokens_details?.reasoning_tokens
        );
    }

    static _getFinishReason(reason) {
        if (reason === null) {
            return null;
        }

        return OpenRouterProvider.finishReasons[reason] ?? reason.toUpperCase();
    }
}

export default OpenRouterProvider;
