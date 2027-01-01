import { Buffer } from "node:buffer";
import { Readable } from "node:stream";

import { describe, expect, test, vi } from "vitest";

import GeminiProvider from "../../../src/ai/providers/GeminiProvider.js";

import Util from "../../../src/util/Util.js";

const second = Util.durationMillis.second,
    hour = Util.durationMillis.hour;

const provider = new GeminiProvider(null, ["key"], { endpoint: "https://gemini.test/v1beta" });

const quotaError = (quotaId, retryDelay) => ({
    details: [
        {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [{ quotaId, quotaValue: "20" }]
        },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }
    ]
});

describe("GeminiProvider", () => {
    test("builds generate and streaming requests with optional thinking level", () => {
        const body = { contents: [{ role: "user", parts: [{ text: "hi" }] }] };

        const standard = provider.buildRequest("gemini-2.5-flash", "gk-1", body);
        expect(standard.url).toBe("https://gemini.test/v1beta/models/gemini-2.5-flash:generateContent");
        expect(standard.headers["x-goog-api-key"]).toBe("gk-1");
        expect(standard.data).toEqual(body);

        const thinking = provider.buildRequest("gemini-2.5-flash", "gk-1", body, {
            stream: true,
            thinkingLevel: "low"
        });
        expect(thinking.url).toBe("https://gemini.test/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse");
        expect(thinking.data.generationConfig.thinkingConfig).toEqual({
            thinkingLevel: "low",
            includeThoughts: true
        });

        const nonStreamThinking = provider.buildRequest("gemini-2.5-flash", "gk-1", body, {
            stream: false,
            thinkingLevel: "low"
        });
        expect(nonStreamThinking.data.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
    });

    test("keeps native model parts when switching to Gemini", () => {
        const parts = [{ text: "Answer", thoughtSignature: "gemini-signature" }];
        const contents = [
            {
                role: "model",
                parts,
                providerContext: { provider: "openrouter", model: "vendor/model", data: { reasoning: "opaque" } }
            }
        ];

        const request = provider.buildRequest("gemini", "key", { contents });
        expect(request.data.contents).toEqual([{ role: "model", parts }]);
    });

    test("reads the retry delay Google sends", () => {
        expect(
            GeminiProvider.getRetryDelay(quotaError("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "39s"))
        ).toBe(39 * second);
        expect(GeminiProvider.getRetryDelay(quotaError("x", "1.2s"))).toBe(1.2 * second);
        expect(GeminiProvider.getRetryDelay({ message: "Please retry in 2.5s.", details: "missing" })).toBe(
            2.5 * second
        );
        expect(GeminiProvider.getRetryDelay({ message: "no details" })).toBeNull();
        expect(GeminiProvider.getRetryDelay(undefined)).toBeNull();
    });

    test("waits for the daily reset when a 429 hits the daily quota", () => {
        const minute = quotaError("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "39s"),
            day = quotaError("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "39s");

        expect(GeminiProvider.isDailyLimit(minute)).toBe(false);
        expect(GeminiProvider.isDailyLimit(day)).toBe(true);

        expect(provider.getUnblockDelay({ status: 429, data: { error: minute } })).toBe(39 * second);
        expect(provider.getUnblockDelay({ status: 503, data: { error: day } })).toBe(39 * second);
        expect(provider.getUnblockDelay({ status: 503, headers: { "retry-after": "30" } })).toBe(30 * second);

        vi.useFakeTimers();

        try {
            vi.setSystemTime(new Date("2026-11-24T20:00:00Z"));
            expect(provider.getUnblockDelay({ status: 429, data: { error: day } })).toBe(12 * hour);
        } finally {
            vi.useRealTimers();
        }
    });

    test("counts down to midnight Pacific time", () => {
        expect(GeminiProvider.getTimeToDailyReset(new Date("2026-11-24T08:00:00Z"))).toBe(24 * hour);
        expect(GeminiProvider.getTimeToDailyReset(new Date("2026-11-24T20:00:00Z"))).toBe(12 * hour);
        expect(GeminiProvider.getTimeToDailyReset(new Date("2026-03-08T08:00:00Z"))).toBe(23 * hour);
        expect(GeminiProvider.getTimeToDailyReset(new Date("2026-11-01T07:00:00Z"))).toBe(25 * hour);

        expect(
            provider.getQuotaKey(
                {
                    status: 429,
                    data: { error: quotaError("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "10s") }
                },
                "gemini-2.5-flash",
                0
            )
        ).toBe("gemini:gemini-2.5-flash#0");
        expect(
            provider.getQuotaKey(
                { status: 429, data: { error: quotaError("GenerateRequestsPerDayPerProject-FreeTier", "10s") } },
                "gemini-2.5-flash",
                0
            )
        ).toBe("gemini#0");
    });

    test("rejects malformed or non-object SSE events as AIError", async () => {
        const sse = events => Readable.from(events.map(event => Buffer.from(`data: ${event}\n\n`)));

        await expect(provider.readStream(sse(["{bad-json"]), async () => {})).rejects.toThrow("malformed stream data");
        await expect(provider.readStream(sse(["null"]), async () => {})).rejects.toThrow("malformed stream data");
    });

    test("filters pure thought chunks while keeping thoughtSignature and refreshing onParts", async () => {
        const events = [
            { usageMetadata: { totalTokenCount: 1 } },
            { candidates: [{ content: { parts: [{ text: "thinking...", thought: true }] } }] },
            {
                candidates: [
                    {
                        content: {
                            parts: [{ text: "signed", thought: true, thoughtSignature: "sig-1" }, { text: "answer" }]
                        },
                        finishReason: "STOP"
                    }
                ]
            }
        ];

        const stream = Readable.from(events.map(event => Buffer.from(`data: ${JSON.stringify(event)}\n\n`))),
            calls = [];

        const result = await provider.readStream(stream, parts => {
            calls.push(parts);
        });

        expect(calls).toEqual([
            [],
            [],
            [{ text: "signed", thought: true, thoughtSignature: "sig-1" }, { text: "answer" }]
        ]);
        expect(result.parts).toEqual([
            { text: "signed", thought: true, thoughtSignature: "sig-1" },
            { text: "answer" }
        ]);
        expect(result.finishReason).toBe("STOP");
    });

    test("aborts a stalled Gemini stream via AbortSignal and destroys it", async () => {
        const stream = new Readable({ read() {} }),
            controller = new AbortController();

        const pending = provider.readStream(stream, () => {}, controller.signal);
        controller.abort(new DOMException("Timed out", "AbortError"));

        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        expect(stream.destroyed).toBe(true);
    });
});
