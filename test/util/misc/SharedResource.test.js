import { describe, expect, test, vi } from "vitest";

import SharedResource from "../../../src/util/misc/SharedResource.js";

describe("SharedResource", () => {
    test("lazily creates once, tracks owners idempotently, and destroys only on last release", () => {
        const destroy = vi.fn();
        const instance = { id: 1 };
        const create = vi.fn(() => instance);

        const resource = new SharedResource(create, { destroy });
        const ownerA = { name: "a" };
        const ownerB = { name: "b" };

        expect(resource.initialized).toBe(false);
        expect(resource.size).toBe(0);

        expect(resource.acquire(ownerA)).toBe(instance);
        expect(resource.acquire(ownerA)).toBe(instance);
        expect(resource.acquire(ownerB)).toBe(instance);

        expect(create).toHaveBeenCalledTimes(1);
        expect(resource.initialized).toBe(true);
        expect(resource.size).toBe(2);
        expect(resource.has(ownerA)).toBe(true);
        expect(resource.has(ownerB)).toBe(true);

        expect(resource.release(ownerA)).toBe(true);
        expect(resource.release(ownerA)).toBe(false);
        expect(destroy).not.toHaveBeenCalled();
        expect(resource.get()).toBe(instance);

        expect(resource.release(ownerB)).toBe(true);
        expect(destroy).toHaveBeenCalledExactlyOnceWith(instance);
        expect(resource.initialized).toBe(false);
        expect(resource.size).toBe(0);
    });

    test("destroys previous value on set and reset, and ignores nullish values", () => {
        const destroy = vi.fn();
        const first = { id: 1 };
        const second = { id: 2 };
        const resource = new SharedResource(() => first, { destroy });

        expect(resource.get()).toBe(first);

        resource.set(second);
        expect(destroy).toHaveBeenCalledExactlyOnceWith(first);
        expect(resource.get()).toBe(second);

        resource.set(second);
        expect(destroy).toHaveBeenCalledTimes(1);

        resource.set(null);
        expect(destroy).toHaveBeenCalledTimes(2);
        expect(destroy).toHaveBeenLastCalledWith(second);
        expect(resource.get()).toBeNull();

        resource.reset();
        expect(destroy).toHaveBeenCalledTimes(2);
        expect(resource.initialized).toBe(false);
    });

    test("validates factory and destroy hooks", () => {
        expect(() => new SharedResource("nope")).toThrow("Shared resource factory must be a function");
        expect(() => new SharedResource(() => ({}), { destroy: 123 })).toThrow(
            "Shared resource destroy hook must be a function"
        );
    });
});
