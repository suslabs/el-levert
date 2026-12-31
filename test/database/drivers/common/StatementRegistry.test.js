import { describe, expect, test } from "vitest";

import StatementRegistry from "../../../../src/database/drivers/common/StatementRegistry.js";

function makeStatement(options = {}) {
    const { finalized = false, error = null } = options;

    return {
        finalized,
        finalize: async function finalize() {
            if (error !== null) {
                throw error;
            }

            this.finalized = true;
        }
    };
}

describe("StatementRegistry", () => {
    test("tracks unkeyed statements with add, has, delete, iteration, and size", () => {
        const registry = new StatementRegistry();
        const first = makeStatement();
        const second = makeStatement();

        registry.add(first);
        registry.add(second);

        expect(registry.size).toBe(2);
        expect(registry.has(first)).toBe(true);
        expect(Array.from(registry)).toEqual([first, second]);

        expect(registry.delete(first)).toBe(true);
        expect(registry.has(first)).toBe(false);
        expect(registry.delete(first)).toBe(false);
        expect(registry.size).toBe(1);
    });

    test("tracks keyed statements with set, get, entries, and conditional delete", () => {
        const registry = new StatementRegistry();
        const key = {};
        const first = makeStatement();
        const second = makeStatement();

        registry.set(key, first);

        expect(registry.get(key)).toBe(first);
        expect(Array.from(registry.entries())).toEqual([[key, first]]);

        expect(registry.delete(key, second)).toBe(false);
        expect(registry.get(key)).toBe(first);

        expect(registry.delete(key, first)).toBe(true);
        expect(registry.get(key)).toBeUndefined();
    });

    test("finalizeAll skips already-finalized statements, clears registry, and aggregates failures", async () => {
        const registry = new StatementRegistry();
        const first = makeStatement();
        const alreadyFinalized = makeStatement({ finalized: true });

        registry.add(first);
        registry.add(alreadyFinalized);

        await registry.finalizeAll();

        expect(first.finalized).toBe(true);
        expect(alreadyFinalized.finalized).toBe(true);
        expect(registry.size).toBe(0);

        const singleErr = new Error("single fail");
        registry.add(makeStatement({ error: singleErr }));

        await expect(registry.finalizeAll()).rejects.toBe(singleErr);
        expect(registry.size).toBe(0);

        const errA = new Error("fail a");
        const errB = new Error("fail b");
        const healthy = makeStatement();

        registry.add(makeStatement({ error: errA }));
        registry.add(healthy);
        registry.add(makeStatement({ error: errB }));

        await expect(registry.finalizeAll()).rejects.toMatchObject({
            name: "AggregateError",
            message: "Statement finalization failed",
            errors: [errA, errB]
        });
        expect(healthy.finalized).toBe(true);
        expect(registry.size).toBe(0);
    });
});
