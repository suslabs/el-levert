import { Buffer } from "node:buffer";
import { Readable } from "node:stream";

import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

import Util from "../../src/util/Util.js";

const second = Util.durationMillis.second;

let runtime, ModelRouter, GeminiProvider, OpenRouterProvider;

beforeAll(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    ModelRouter = (await import("../../src/ai/ModelRouter.js")).default;
    GeminiProvider = (await import("../../src/ai/providers/GeminiProvider.js")).default;
    OpenRouterProvider = (await import("../../src/ai/providers/OpenRouterProvider.js")).default;
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

describe("ModelRouter", () => {
    test("retries an OpenRouter thinking rejection with model defaults for the rest of the request", async () => {
        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({
                    status: 400,
                    data: {
                        error: {
                            message: "Provider returned error",
                            metadata: { raw: '{"error":{"message":"Unsupported reasoning_effort: high"}}' }
                        }
                    }
                })
                .mockResolvedValue({
                    status: 200,
                    data: { choices: [{ message: { content: "ok" } }] }
                })
        };
        const provider = new OpenRouterProvider(http, ["sk-1"], {
            endpoint: "https://openrouter.test/api/v1",
            thinkingLevel: "high"
        });
        const providers = new Map([["openrouter", provider]]);
        const model = ModelRouter.parseModel("openrouter:vendor/model", ["openrouter"], "openrouter");
        const router = new ModelRouter(http, providers, [model]);
        const body = { contents: [{ role: "user", parts: [{ text: "hi" }] }] };
        const state = router.createState();

        await expect(router.generate(body, state)).resolves.toMatchObject({ parts: [{ text: "ok" }] });
        await router.generate(body, state, { toolStep: true });
        await router.generate(body, router.createState());

        expect(http.request.mock.calls.map(([req]) => [req.data.model, req.data.reasoning])).toEqual([
            ["vendor/model", { effort: "high" }],
            ["vendor/model", undefined],
            ["vendor/model", undefined],
            ["vendor/model", { effort: "high" }]
        ]);
    });

    test("skips remaining free models when an OpenRouter key hits an account free-tier limit", async () => {
        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({
                    status: 429,
                    headers: {},
                    data: {
                        error: {
                            code: 429,
                            message: "Rate limit exceeded: free-models-per-day",
                            metadata: {
                                limit_source: "openrouter_free_tier_per_day",
                                headers: {
                                    "X-RateLimit-Reset": String(Date.now() + Util.durationMillis.minute)
                                }
                            }
                        }
                    }
                })
                .mockResolvedValueOnce({
                    status: 200,
                    headers: {},
                    data: { choices: [{ message: { content: "paid ok" }, finish_reason: "stop" }] }
                })
        };

        const provider = new OpenRouterProvider(http, ["sk-1"], { endpoint: "https://openrouter.test/api/v1" }),
            providers = new Map([["openrouter", provider]]);

        const models = [
            ModelRouter.parseModel("openrouter:vendor/a:free", ["openrouter"], "openrouter"),
            ModelRouter.parseModel("openrouter:vendor/b:free", ["openrouter"], "openrouter"),
            ModelRouter.parseModel("openrouter:vendor/paid", ["openrouter"], "openrouter")
        ];

        const router = new ModelRouter(http, providers, models, {
            modelCooldown: second,
            maxModelCooldown: 5 * second
        });
        const out = await router.generate(
            { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
            router.createState()
        );

        expect(out.parts).toEqual([{ text: "paid ok" }]);
        expect(http.request).toHaveBeenCalledTimes(2);
        expect(http.request.mock.calls[1][0].data.model).toBe("vendor/paid");
        expect(router.quotas.isLimited("openrouter:free#0")).toBe(true);
    });

    test("falls back to the next model on malformed SSE streams and unsupported json_schema errors", async () => {
        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({
                    status: 200,
                    data: Readable.from([Buffer.from("data: {bad-json\n\n")])
                })
                .mockResolvedValueOnce({
                    status: 200,
                    data: Readable.from([
                        Buffer.from('data: {"choices":[{"delta":{"content":"recovered"},"finish_reason":"stop"}]}\n\n')
                    ])
                })
                .mockResolvedValueOnce({
                    status: 400,
                    data: { error: { message: "Model does not support response_format json_schema" } }
                })
                .mockResolvedValueOnce({
                    status: 200,
                    data: { choices: [{ message: { content: "json fallback" } }] }
                })
                .mockResolvedValueOnce({
                    status: 400,
                    data: Readable.from([
                        Buffer.from(
                            JSON.stringify({ error: { message: "Provider does not support structured_outputs" } })
                        )
                    ])
                })
                .mockResolvedValueOnce({
                    status: 200,
                    data: Readable.from([
                        Buffer.from(
                            'data: {"choices":[{"delta":{"content":"stream schema fallback"},"finish_reason":"stop"}]}\n\n'
                        )
                    ])
                })
                .mockResolvedValueOnce({
                    status: 400,
                    data: Readable.from([Buffer.from(JSON.stringify({ error: { message: "Invalid input" } }))])
                })
        };

        const provider = new OpenRouterProvider(http, ["sk-1"], { endpoint: "https://openrouter.test/api/v1" }),
            providers = new Map([["openrouter", provider]]);

        const models = [
            ModelRouter.parseModel("openrouter:vendor/a", ["openrouter"], "openrouter"),
            ModelRouter.parseModel("openrouter:vendor/b", ["openrouter"], "openrouter")
        ];

        const router = new ModelRouter(http, providers, models);
        const onRestart = vi.fn(),
            options = { onParts: () => {}, onRestart };

        const streamed = await router.stream(
            { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
            router.createState(),
            options
        );
        expect(streamed.parts).toEqual([{ text: "recovered" }]);
        expect(streamed.calls).toEqual([]);
        expect(onRestart).toHaveBeenCalledOnce();
        expect(onRestart.mock.contexts).toEqual([options]);

        const generated = await router.generate(
            {
                contents: [{ role: "user", parts: [{ text: "hi" }] }],
                generationConfig: { responseSchema: { type: "object" } }
            },
            router.createState()
        );
        expect(generated.parts).toEqual([{ text: "json fallback" }]);

        const schemaStreamed = await router.stream(
            {
                contents: [{ role: "user", parts: [{ text: "hi" }] }],
                generationConfig: { responseSchema: { type: "object" } }
            },
            router.createState()
        );
        expect(schemaStreamed.parts).toEqual([{ text: "stream schema fallback" }]);

        await expect(
            router.stream({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }, router.createState(), {
                onParts: () => {},
                onRestart
            })
        ).rejects.toThrow("Invalid input");
    });

    test("rejects responses with the wrong tool without publishing their parts", async () => {
        const toolCall = { index: 0, id: "c1", function: { name: "search_web", arguments: '{"query":"PEX"}' } };
        const rejectedDelta = { content: "Discard this text.", tool_calls: [toolCall] };

        const response = (delta, finishReason) => {
            const chunk = { choices: [{ delta, finish_reason: finishReason }] };
            const data = Readable.from([Buffer.from(`data: ${JSON.stringify(chunk)}\n\n`)]);
            return { status: 200, data };
        };
        const http = {
            request: vi
                .fn()
                .mockImplementationOnce(() => response(rejectedDelta, "tool_calls"))
                .mockImplementationOnce(() => response({ content: "No call on the second model." }, "stop"))
                .mockImplementationOnce(() => response({ content: "The image search did not run." }, "stop"))
        };
        const provider = new OpenRouterProvider(http, ["sk-1"], { endpoint: "https://openrouter.test/api/v1" });
        const providers = new Map([["openrouter", provider]]);
        const models = ["vendor/first", "vendor/second"].map(model =>
            ModelRouter.parseModel(model, ["openrouter"], "openrouter")
        );
        const router = new ModelRouter(http, providers, models);
        const state = router.createState();
        const onParts = vi.fn();

        const answerBody = { contents: [{ role: "user", parts: [{ text: "Find an image of PEX." }] }] };
        const toolBody = {
            ...answerBody,
            tools: [{ functionDeclarations: [{ name: "search_images" }, { name: "search_web" }] }],
            toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["search_images"] } }
        };

        await expect(router.stream(toolBody, state, { onParts })).rejects.toThrow(
            'No model returned required tool "search_images"'
        );
        expect(onParts).not.toHaveBeenCalled();

        await expect(router.stream(answerBody, state, { onParts })).resolves.toMatchObject({
            parts: [{ text: "The image search did not run." }],
            calls: []
        });
        expect(http.request.mock.calls.map(([req]) => req.data.model)).toEqual([
            "vendor/first",
            "vendor/second",
            "vendor/first"
        ]);
        expect(onParts.mock.calls).toEqual([[[{ text: "The image search did not run." }]]]);
    });

    test("propagates stepSignal aborts without cooling down the model or switching providers", async () => {
        const stepController = new AbortController();
        const http = {
            request: vi.fn((req, ...rest) => {
                stepController.abort();
                const err = new Error("aborted");
                err.name = "AbortError";
                return Promise.reject(err);
            })
        };
        const provider = new OpenRouterProvider(http, ["sk-1"], { endpoint: "https://openrouter.test/api/v1" });
        const providers = new Map([["openrouter", provider]]);
        const models = ["vendor/first", "vendor/second"].map(model =>
            ModelRouter.parseModel(model, ["openrouter"], "openrouter")
        );
        const router = new ModelRouter(http, providers, models, { modelCooldown: second, maxModelCooldown: second });
        const state = router.createState();
        const onRestart = vi.fn();

        const body = { contents: [{ role: "user", parts: [{ text: "hi" }] }] };

        await expect(
            router.stream(body, state, { stepSignal: stepController.signal, onRestart })
        ).rejects.toMatchObject({
            name: "AIError",
            ref: { stepAborted: true }
        });

        expect(http.request).toHaveBeenCalledTimes(1);
        expect(onRestart).not.toHaveBeenCalled();
        expect(router.quotas.isLimited("openrouter:vendor/first#0")).toBe(false);
        expect(state.failed.size).toBe(0);
    });

    test("gives session signal precedence over stepSignal when both abort", async () => {
        const sessionController = new AbortController();
        const stepController = new AbortController();
        const http = {
            request: vi.fn(() => {
                stepController.abort();
                sessionController.abort();
                const err = new Error("aborted");
                err.name = "AbortError";
                return Promise.reject(err);
            })
        };
        const provider = new OpenRouterProvider(http, ["sk-1"], { endpoint: "https://openrouter.test/api/v1" });
        const router = new ModelRouter(http, new Map([["openrouter", provider]]), [
            ModelRouter.parseModel("openrouter:vendor/first", ["openrouter"], "openrouter")
        ]);

        await expect(
            router.stream({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }, router.createState(), {
                signal: sessionController.signal,
                stepSignal: stepController.signal
            })
        ).rejects.toThrow("Answer cancelled");
    });

    test("getStatus reports exact cooldown scopes, rejected keys, probing, and no-thinking models without secrets", async () => {
        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({
                    status: 401,
                    data: { error: { message: "bad key" } }
                })
                .mockResolvedValueOnce({
                    status: 429,
                    headers: { "retry-after": "30" },
                    data: {
                        error: {
                            code: 429,
                            message: "Rate limit exceeded: free-models-per-day",
                            metadata: { limit_source: "openrouter_free_tier_per_day" }
                        }
                    }
                })
        };
        const provider = new OpenRouterProvider(http, ["sk-secret-1", "sk-secret-2"], {
            endpoint: "https://openrouter.test/api/v1"
        });
        const models = [ModelRouter.parseModel("openrouter:vendor/a:free", ["openrouter"], "openrouter")];
        const router = new ModelRouter(http, new Map([["openrouter", provider]]), models, {
            modelCooldown: second,
            maxModelCooldown: 60 * second
        });
        const state = router.createState();

        await expect(router.generate({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }, state)).rejects.toThrow(
            "All models are unavailable"
        );

        router.noThinkingModels.add("openrouter:vendor/a:free");

        const status = router.getStatus();
        expect(status).toHaveLength(2);
        expect(status[0]).toMatchObject({
            model: "openrouter:vendor/a:free",
            key: 1,
            state: "rejected",
            rejectedStatus: 401,
            thinkingDisabled: true
        });
        expect(status[1]).toMatchObject({
            model: "openrouter:vendor/a:free",
            key: 2,
            state: "cooldown",
            scope: "openrouter:free#1",
            status: 429,
            hits: 1,
            thinkingDisabled: true
        });
        expect(status[1].remainingMs).toBeGreaterThan(0);
        expect(JSON.stringify(status)).not.toContain("sk-secret");
        expect(state.trace.map(entry => [entry.kind, entry.key, entry.outcome, entry.status])).toEqual([
            ["model", 1, "http_error", 401],
            ["model", 2, "http_error", 429]
        ]);
    });

    test("records omitted forced tool in state.trace and caps trace length", async () => {
        const response = (delta, finishReason) => ({
            status: 200,
            data: Readable.from([
                Buffer.from(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finishReason }] })}\n\n`)
            ])
        });
        const http = {
            request: vi
                .fn()
                .mockImplementationOnce(() => response({ content: "skipped" }, "stop"))
                .mockImplementationOnce(() =>
                    response(
                        { tool_calls: [{ index: 0, id: "c1", function: { name: "search_images", arguments: "{}" } }] },
                        "tool_calls"
                    )
                )
        };
        const provider = new OpenRouterProvider(http, ["sk-1"], { endpoint: "https://openrouter.test/api/v1" });
        const models = ["vendor/first", "vendor/second"].map(model =>
            ModelRouter.parseModel(model, ["openrouter"], "openrouter")
        );
        const router = new ModelRouter(http, new Map([["openrouter", provider]]), models);
        const state = router.createState();

        const toolBody = {
            contents: [{ role: "user", parts: [{ text: "find image" }] }],
            tools: [{ functionDeclarations: [{ name: "search_images" }] }],
            toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["search_images"] } }
        };

        await router.stream(toolBody, state);
        expect(state.trace.map(entry => [entry.model, entry.outcome])).toEqual([
            ["vendor/first", "omitted_tool"],
            ["vendor/second", "ok"]
        ]);

        for (let i = 0; i < ModelRouter.maxTraceEntries + 10; i++) {
            ModelRouter.recordTrace(state, { kind: "tool", name: `t${i}`, elapsedMs: i, ok: true, error: null });
        }

        expect(state.trace).toHaveLength(ModelRouter.maxTraceEntries);
        expect(state.trace.at(-1).name).toBe(`t${ModelRouter.maxTraceEntries + 9}`);
    });

    test("destroys a stalled stream on timeout and falls back to the next model", async () => {
        const stalled = new Readable({ read() {} });

        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({ status: 200, data: stalled })
                .mockResolvedValueOnce({
                    status: 200,
                    data: Readable.from([
                        Buffer.from(
                            `data: ${JSON.stringify({
                                candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }]
                            })}\n\n`
                        )
                    ])
                })
        };

        const provider = new GeminiProvider(http, ["gk-1"], {
            endpoint: "https://gemini.test/v1beta",
            thinkingLevel: "high"
        });
        const models = ["gemini-first", "gemini-second"].map(model =>
            ModelRouter.parseModel(model, ["gemini"], "gemini")
        );
        const router = new ModelRouter(http, new Map([["gemini", provider]]), models, {
            requestTimeout: second
        });
        const state = router.createState();

        const result = await router.stream({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }, state, {
            timeLeft: 5 * second
        });

        expect(stalled.destroyed).toBe(true);
        expect(result.parts).toEqual([{ text: "ok" }]);
        expect(state.trace.map(entry => [entry.model, entry.outcome])).toEqual([
            ["gemini-first", "timeout"],
            ["gemini-second", "ok"]
        ]);
    });

    test("falls back to the next key or model on transient network errors", async () => {
        const resetErr = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
        const axiosNetErr = Object.assign(new Error("Network Error"), { name: "AxiosError" });

        const http = {
            request: vi
                .fn()
                .mockRejectedValueOnce(resetErr)
                .mockRejectedValueOnce(axiosNetErr)
                .mockResolvedValueOnce({
                    status: 200,
                    data: { candidates: [{ content: { parts: [{ text: "recovered" }] } }] }
                })
        };

        const provider = new GeminiProvider(http, ["gk-1", "gk-2"], {
            endpoint: "https://gemini.test/v1beta",
            thinkingLevel: "high"
        });
        const models = ["gemini-first", "gemini-second"].map(model =>
            ModelRouter.parseModel(model, ["gemini"], "gemini")
        );
        const router = new ModelRouter(http, new Map([["gemini", provider]]), models);
        const state = router.createState();

        const result = await router.generate({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }, state, {
            timeLeft: 5
        });

        expect(result.parts).toEqual([{ text: "recovered" }]);
        expect(state.trace.map(entry => [entry.model, entry.key, entry.outcome])).toEqual([
            ["gemini-first", 1, "network_error"],
            ["gemini-first", 2, "network_error"],
            ["gemini-second", 1, "ok"]
        ]);
    });

    test("honors options.thinkingLevel override", async () => {
        const http = {
            request: vi.fn().mockResolvedValueOnce({
                status: 200,
                data: { candidates: [{ content: { parts: [{ text: "fast" }] } }] }
            })
        };

        const provider = new GeminiProvider(http, ["gk-1"], {
            endpoint: "https://gemini.test/v1beta",
            thinkingLevel: "high"
        });
        const models = ["gemini-first"].map(model => ModelRouter.parseModel(model, ["gemini"], "gemini"));
        const router = new ModelRouter(http, new Map([["gemini", provider]]), models);
        const state = router.createState();

        await router.generate({ contents: [{ role: "user", parts: [{ text: "classify" }] }] }, state, {
            timeLeft: 5,
            thinkingLevel: "low"
        });

        expect(http.request.mock.calls[0][0].data.generationConfig.thinkingConfig).toEqual({
            thinkingLevel: "low"
        });
    });
});
