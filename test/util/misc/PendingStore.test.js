import { describe, expect, test, vi } from "vitest";

import PendingStore from "../../../src/util/misc/PendingStore.js";

describe("PendingStore", () => {
    test("stores, iterates, pops, and deletes pending entries", () => {
        const store = new PendingStore();

        expect(store.set("a", 0)).toBe(store);
        store.set(2, { ok: true });

        expect(store.size).toBe(2);
        expect(store.has("a")).toBe(true);
        expect(store.get("a")).toBe(0);
        expect([...store.keys()]).toEqual(["a", 2]);
        expect([...store.values()]).toEqual([0, { ok: true }]);
        expect([...store]).toEqual([
            ["a", 0],
            [2, { ok: true }]
        ]);

        expect(store.take("a")).toBe(0);
        expect(store.take("a")).toBeNull();
        expect(store.has("a")).toBe(false);

        expect(store.delete(2)).toBe(true);
        expect(store.delete(2)).toBe(false);
        expect(store.size).toBe(0);
    });

    test("clears entries before invoking clear callbacks", () => {
        const seen = [],
            onDefaultClear = vi.fn((value, key) => seen.push([key, value, store.size])),
            store = new PendingStore({ onClear: onDefaultClear });

        store.set("one", 1);
        store.set("two", 2);
        store.clear();

        expect(store.size).toBe(0);
        expect(seen).toEqual([
            ["one", 1, 0],
            ["two", 2, 0]
        ]);

        const onOverride = vi.fn((value, key) => {
            if (key === "first") {
                store.set("reentrant", 99);
            }
        });

        store.set("first", 1);
        store.clear(onOverride);
        expect(onOverride).toHaveBeenCalledOnce();
        expect(store.get("reentrant")).toBe(99);
    });
});
