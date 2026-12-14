import { Buffer } from "node:buffer";
import { Readable } from "node:stream";

import { describe, expect, test, vi } from "vitest";

vi.mock("../../src/LevertClient.js", () => ({
    getLogger: () => ({ warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() })
}));

import ModelRouter from "../../src/ai/ModelRouter.js";
import OpenRouterProvider from "../../src/ai/providers/OpenRouterProvider.js";

import Util from "../../src/util/Util.js";

const second = Util.durationMillis.second;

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
        const onRestart = vi.fn();

        const streamed = await router.stream(
            { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
            router.createState(),
            { onParts: () => {}, onRestart }
        );
        expect(streamed.parts).toEqual([{ text: "recovered" }]);
        expect(onRestart).toHaveBeenCalledOnce();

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
            router.createState(),
            { onParts: () => {}, onRestart }
        );
        expect(schemaStreamed.parts).toEqual([{ text: "stream schema fallback" }]);

        await expect(
            router.stream({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }, router.createState(), {
                onParts: () => {},
                onRestart
            })
        ).rejects.toThrow("Invalid input");
    });
});
