import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import BaseLimiter from "../../../src/util/misc/BaseLimiter.js";
import TimedStore from "../../../src/util/misc/TimedStore.js";

class TestStore extends TimedStore {
    constructor(options) {
        super(options);
        this.expired = [];
    }

    _isExpired(id, entry, now) {
        return entry.value.expired || super._isExpired(id, entry, now);
    }

    _onExpire(item, id) {
        this.expired.push(id);
    }
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe("TimedStore & BaseLimiter", () => {
    test("stores items by raw or object id and supports TTL, touch, clear, and sweep lifecycle", () => {
        const store = new TestStore({ ttl: 100, sweepInterval: 50 });

        expect(store.size).toBe(0);
        expect(store.findItem(null)).toBeNull();
        expect(store.setItem(null, {})).toBe(false);
        expect(store.setItem("null", null)).toBe(false);
        expect(store.setItem("undefined", undefined)).toBe(false);
        expect(store.size).toBe(0);
        expect(store.touch("missing")).toBe(false);
        expect(store.has("a")).toBe(false);

        const entry = { id: "a", expired: true };
        store.setItem("a", entry);
        expect(store.has(entry)).toBe(false);
        expect(store.expired).toEqual(["a"]);

        const active = { id: "ttl", expired: false };
        store.setItem(active, active);
        expect(store.has(active)).toBe(true);
        expect(store.findItem(active)).toBe(active);
        expect(store.size).toBe(1);

        vi.advanceTimersByTime(60);
        expect(store.touch(active)).toBe(true);
        vi.advanceTimersByTime(60);
        expect(store.findItem(active)).toBe(active);
        vi.advanceTimersByTime(60);
        expect(store.has("ttl")).toBe(false);

        store.setItem("b", { id: "b", expired: false }, 0);
        expect(Array.from(store.entries())).toEqual([["b", { id: "b", expired: false }]]);
        expect(Array.from(store.keys())).toEqual(["b"]);
        expect(Array.from(store.values())).toEqual([{ id: "b", expired: false }]);
        expect(store.removeItem({ id: "b" })).toEqual({ id: "b", expired: false });
        expect(store.removeItem("b")).toBeNull();

        store.setItem("c", { id: "c", expired: false });
        expect(store.clear()).toBe(true);
        expect(store.size).toBe(0);

        store.setItem("d", { id: "d", expired: false }, 25);
        vi.advanceTimersByTime(50);
        expect(store.has("d")).toBe(false);

        expect(store.destroy()).toBeUndefined();
        expect(store._sweepLoop.running).toBe(false);
    });

    test("stores false and zero without confusing them with a missing value", () => {
        const store = new TimedStore();

        expect(store.setItem("false", false)).toBe(true);
        expect(store.setItem("zero", 0)).toBe(true);
        expect(store.has("false")).toBe(true);
        expect(store.findItem("zero")).toBe(0);
    });

    test("supports static from on TimedStore subclasses and BaseLimiter call guards", () => {
        const store = TimedStore.from({ sweepInterval: 0 });
        expect(store).toBeInstanceOf(TimedStore);
        expect(TimedStore.from(store)).toBe(store);
        expect(TimedStore.from(null, true)).toBeNull();

        const base = new BaseLimiter();
        expect(base.enableSweep).toBe(false);
        expect(base._sweepLoop).toBeNull();
        expect(() => base.execute("bad")).toThrow("Function must be provided to execute");
        expect(() => base.wrap("bad")).toThrow("Function must be provided to wrap");
        expect(base.execute(() => "blocked")).toBe(false);
        expect(base.reset()).toBe(true);

        const disabledSweep = new TestStore({ sweepInterval: 50, enableSweep: false });
        expect(disabledSweep.enableSweep).toBe(false);
        expect(disabledSweep._sweepLoop).toBeNull();
        disabledSweep.setItem("x", { id: "x", expired: true }, 0);
        disabledSweep.sweepItems();
        vi.advanceTimersByTime(100);
        expect(disabledSweep.has({ id: "never-expires" })).toBe(false);
    });
});
