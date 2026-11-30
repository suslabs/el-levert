import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import ModelQuotas from "../../src/ai/ModelQuotas.js";

import Util from "../../src/util/Util.js";

const second = Util.durationMillis.second;

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe("ModelQuotas", () => {
    test("blocks a model until Google's reset time", () => {
        const quotas = new ModelQuotas(second, 5 * second);

        expect(quotas.getActive("model#0")).toBeNull();
        expect(quotas.limit("model#0", 39 * second, 429)).toBe(39 * second);

        expect(quotas.getActive("model#0")).toMatchObject({ until: Date.now() + 39 * second, status: 429 });
        expect(quotas.getActive("model#1")).toBeNull();

        vi.advanceTimersByTime(39 * second);
        expect(quotas.getActive("model#0")).toBeNull();
    });

    test("backs off exponentially when no reset time is given", () => {
        const quotas = new ModelQuotas(second, 5 * second);

        for (const delay of [second, 2 * second, 4 * second, 5 * second]) {
            expect(quotas.limit("model")).toBe(delay);
            vi.advanceTimersByTime(delay);
        }

        const recover = quotas.acquire("model");
        recover(true);
        expect(quotas.limit("model")).toBe(second);
    });

    test("a concurrent overload cannot cut short an active quota cooldown", () => {
        const quotas = new ModelQuotas(second, 5 * second);

        const release = quotas.acquire("model");
        quotas.limit("model", 39 * second, 429);
        vi.advanceTimersByTime(second);
        release(false);

        expect(quotas.limit("model", null, 503)).toBe(38 * second);
        expect(quotas.getActive("model")).toMatchObject({ hits: 1, status: 429 });
    });

    test("preserves streaming backoff on triage success and clears when a stream recovers", () => {
        const quotas = new ModelQuotas(second, 5 * second);
        quotas.limit("model", null, 503, true);
        expect(quotas.acquire("model")).toBeNull();

        vi.advanceTimersByTime(second);
        const triageProbe = quotas.acquire("model");
        expect(quotas.acquire("model")).toBeNull();

        triageProbe(true, false);

        expect(quotas.limit("model", null, 503, true)).toBe(2 * second);

        vi.advanceTimersByTime(2 * second);
        const streamProbe = quotas.acquire("model");
        streamProbe(true, true);

        expect(quotas.getActive("model")).toBeNull();
        expect(quotas.limit("model", null, 503, true)).toBe(second);
    });
});
