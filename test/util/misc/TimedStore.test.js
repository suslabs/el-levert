import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import BaseLimiter from "../../../src/util/misc/BaseLimiter.js";
import TimedStore from "../../../src/util/misc/TimedStore.js";

import Util from "../../../src/util/Util.js";

const second = Util.durationSeconds.second / Util.durationSeconds.milli;

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe("TimedStore", () => {
    test("uses map keys and values without domain normalization", () => {
        const store = new TimedStore();
        const key = { id: "key" };

        expect(store.set(key, null).set("key", undefined)).toBe(store);
        expect(store.get(key)).toBeNull();
        expect(store.get("key")).toBeUndefined();
        expect(store.has("key")).toBe(true);
        expect(store.has({ id: "key" })).toBe(false);
        expect(store.set(null, false).set("zero", 0).size).toBe(4);
        expect([...store.keys()]).toEqual([key, "key", null, "zero"]);
        expect([...store.values()]).toEqual([null, undefined, false, 0]);
        expect([...store]).toEqual([
            [key, null],
            ["key", undefined],
            [null, false],
            ["zero", 0]
        ]);
        expect(store.delete(key)).toBe(true);
        expect(store.delete(key)).toBe(false);

        store.clear();
        expect(store.size).toBe(0);
    });

    test("refreshes deadlines and expires entries on lookup and automatic sweep", () => {
        const onExpire = vi.fn();
        const store = new TimedStore({ ttl: 2 * second, sweepInterval: second, onExpire });
        store
            .set("lookup", false, second / 2)
            .set("idle", 0)
            .set("keep", "permanent", 0);

        vi.advanceTimersByTime(second / 2);
        expect(store.get("lookup")).toBeUndefined();
        expect(onExpire).toHaveBeenCalledWith(false, "lookup");
        expect(store.touch("idle")).toBe(true);
        expect(store.touch("lookup")).toBe(false);

        vi.advanceTimersByTime(2 * second);
        expect(store.get("idle")).toBeUndefined();
        expect(onExpire).toHaveBeenCalledWith(0, "idle");
        expect(store.get("keep")).toBe("permanent");
        expect(onExpire).toHaveBeenCalledTimes(2);

        store.set("auto", 1);
        vi.advanceTimersByTime(3 * second);
        expect(onExpire).toHaveBeenCalledWith(1, "auto");

        expect(store.destroy()).toBeUndefined();
        expect(store.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    test("allows manual sweeps and respects a consumer's expiration policy", async () => {
        const onExpire = vi.fn().mockResolvedValue(undefined);
        const store = new TimedStore({
            sweepInterval: second,
            enableSweep: false,
            onExpire,
            canExpire: item => !item.busy
        });
        const value = { busy: true };
        store.set("held", value, second);

        vi.advanceTimersByTime(2 * second);
        await store.sweepItems();
        expect(store.has("held")).toBe(true);
        expect(vi.getTimerCount()).toBe(0);

        value.busy = false;
        await store.sweepItems();
        expect(store.size).toBe(0);
        expect(onExpire).toHaveBeenCalledExactlyOnceWith(value, "held");
    });
});

test("BaseLimiter validates call arguments and only exposes its limiter operations", () => {
    const base = new BaseLimiter();

    expect(() => base.execute("bad")).toThrow("Function must be provided to execute");
    expect(() => base.wrap("bad")).toThrow("Function must be provided to wrap");
    expect(base.execute(() => "blocked")).toBe(false);
    expect(base.reset()).toBe(true);
});
