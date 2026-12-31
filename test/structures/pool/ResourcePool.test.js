import { afterEach, describe, expect, test, vi } from "vitest";

import ResourcePool from "../../../src/structures/pool/ResourcePool.js";
import PoolEvents from "../../../src/structures/pool/PoolEvents.js";

function createFactory(overrides = {}) {
    let nextId = 1;

    return {
        create: vi.fn(async () => ({ id: nextId++ })),
        destroy: vi.fn(async () => {}),
        ...overrides
    };
}

afterEach(() => {
    vi.useRealTimers();
});

describe("ResourcePool", () => {
    test("validates factory callbacks and testOnBorrow/testOnReturn requirements", () => {
        expect(() => new ResourcePool()).toThrow("Factory create must be a function");
        expect(() => new ResourcePool({ create: () => {} })).toThrow("Factory destroy must be a function");
        expect(() => new ResourcePool({ create: () => {}, destroy: () => {}, validate: "nope" })).toThrow(
            "Factory validate must be a function"
        );
        expect(() => new ResourcePool(createFactory(), { testOnBorrow: true })).toThrow(
            "Factory validate is required when testOnBorrow or testOnReturn is enabled"
        );
        expect(() => new ResourcePool(createFactory(), { testOnReturn: true })).toThrow(
            "Factory validate is required when testOnBorrow or testOnReturn is enabled"
        );
    });

    test("supports min/max sizing, autostart: false, start(), and ready()", async () => {
        const factory = createFactory();
        const pool = new ResourcePool(factory, {
            min: 2,
            max: 3,
            autostart: false
        });

        expect(pool.started).toBe(false);
        expect(pool.size).toBe(0);
        expect(pool.min).toBe(2);
        expect(pool.max).toBe(3);

        pool.start();
        expect(pool.started).toBe(true);

        await pool.ready();
        expect(pool.available).toBe(2);
        expect(pool.size).toBe(2);
        expect(pool.spareResourceCapacity).toBe(1);

        await pool.drain();
        await pool.clear();
    });

    test("handles acquire, release, destroy, use, and rejects unknown resources", async () => {
        const factory = createFactory();
        const pool = new ResourcePool(factory, { min: 0, max: 2 });

        const r1 = await pool.acquire();
        expect(pool.isBorrowedResource(r1)).toBe(true);
        expect(pool.borrowed).toBe(1);

        await expect(pool.release({})).rejects.toMatchObject({
            name: "PoolError",
            message: "Resource not currently part of this pool"
        });
        await expect(pool.destroy({})).rejects.toMatchObject({
            name: "PoolError",
            message: "Resource not currently part of this pool"
        });

        await pool.release(r1);
        expect(pool.isBorrowedResource(r1)).toBe(false);
        expect(pool.available).toBe(1);

        const value = await pool.use(async res => {
            expect(res).toBe(r1);
            return "ok";
        });
        expect(value).toBe("ok");
        expect(pool.available).toBe(1);

        await expect(
            pool.use(async res => {
                expect(res).toBe(r1);
                throw new Error("boom");
            })
        ).rejects.toThrow("boom");

        await pool.drain();
        await pool.clear();
        expect(factory.destroy).toHaveBeenCalledWith(r1);
    });

    test("orders idle resources according to fifo option", async () => {
        const fifoPool = new ResourcePool(createFactory(), { min: 0, max: 2, fifo: true });
        const f1 = await fifoPool.acquire();
        const f2 = await fifoPool.acquire();
        await fifoPool.release(f1);
        await fifoPool.release(f2);
        expect(await fifoPool.acquire()).toBe(f1);
        expect(await fifoPool.acquire()).toBe(f2);
        await fifoPool.release(f1);
        await fifoPool.release(f2);
        await fifoPool.drain();
        await fifoPool.clear();

        const lifoPool = new ResourcePool(createFactory(), { min: 0, max: 2, fifo: false });
        const l1 = await lifoPool.acquire();
        const l2 = await lifoPool.acquire();
        await lifoPool.release(l1);
        await lifoPool.release(l2);
        expect(await lifoPool.acquire()).toBe(l2);
        expect(await lifoPool.acquire()).toBe(l1);
        await lifoPool.release(l1);
        await lifoPool.release(l2);
        await lifoPool.drain();
        await lifoPool.clear();
    });

    test("dispatches waiting clients by priority and clamps out-of-range priorities", async () => {
        const pool = new ResourcePool(createFactory(), { min: 0, max: 1, priorityRange: 3 });
        const held = await pool.acquire();

        const order = [];
        const pLow = pool.acquire(2).then(r => {
            order.push("low");
            return pool.release(r);
        });
        const pClamped = pool.acquire(99).then(r => {
            order.push("clamped");
            return pool.release(r);
        });
        const pHigh = pool.acquire(0).then(r => {
            order.push("high");
            return pool.release(r);
        });

        expect(pool.pending).toBe(3);

        await pool.release(held);
        await Promise.all([pLow, pClamped, pHigh]);

        expect(order).toEqual(["high", "low", "clamped"]);

        await pool.drain();
        await pool.clear();
    });

    test("enforces maxWaitingClients limit", async () => {
        const pool = new ResourcePool(createFactory(), { min: 0, max: 1, maxWaitingClients: 1 });
        const held = await pool.acquire();
        const waiting = pool.acquire();

        await expect(pool.acquire()).rejects.toMatchObject({
            name: "PoolError",
            message: "Max waiting clients count exceeded"
        });

        await pool.release(held);
        const next = await waiting;
        await pool.release(next);

        await pool.drain();
        await pool.clear();
    });

    test("rejects timed-out acquires with PoolTimeoutError and removes them from queue", async () => {
        vi.useFakeTimers();

        const pool = new ResourcePool(createFactory(), { min: 0, max: 1, acquireTimeoutMillis: 50 });
        const held = await pool.acquire();
        const timedOut = pool.acquire();

        expect(pool.pending).toBe(1);

        const expectation = expect(timedOut).rejects.toMatchObject({
            name: "PoolTimeoutError",
            message: "Resource request timed out"
        });

        await vi.advanceTimersByTimeAsync(50);
        await expectation;
        expect(pool.pending).toBe(0);

        await pool.release(held);
        await pool.drain();
        await pool.clear();
    });

    test("emits factoryCreateError and factoryDestroyError including destroy timeouts", async () => {
        const createErr = new Error("create fail");
        const destroyErr = new Error("destroy fail");
        const createdErrors = [];
        const destroyedErrors = [];

        let shouldFailCreate = true;
        const factory = createFactory({
            create: vi.fn(async () => {
                if (shouldFailCreate) {
                    shouldFailCreate = false;
                    throw createErr;
                }

                return { id: 1 };
            }),
            destroy: vi.fn(async () => {
                throw destroyErr;
            })
        });

        const pool = new ResourcePool(factory, { min: 0, max: 1 });
        pool.on(PoolEvents.factoryCreateError, err => createdErrors.push(err));
        pool.on(PoolEvents.factoryDestroyError, err => destroyedErrors.push(err));

        const res = await pool.acquire();
        expect(createdErrors).toEqual([createErr]);

        await pool.destroy(res);
        await pool.drain();
        await pool.clear();
        expect(destroyedErrors).toEqual([destroyErr]);

        const timeoutErrors = [];
        const slowPool = new ResourcePool(
            createFactory({
                destroy: () => new Promise(() => {})
            }),
            { min: 0, max: 1, destroyTimeoutMillis: 25 }
        );
        slowPool.on(PoolEvents.factoryDestroyError, err => timeoutErrors.push(err));

        const slowRes = await slowPool.acquire();
        await slowPool.destroy(slowRes);
        await slowPool.clear();

        expect(timeoutErrors).toHaveLength(1);
        expect(timeoutErrors[0].name).toBe("PoolError");
        expect(timeoutErrors[0].message).toBe("Destroy timed out");

        await slowPool.drain();
    });

    test("validates resources on borrow and return and destroys invalid or throwing ones", async () => {
        const invalidIds = new Set([1]);
        const throwingIds = new Set([2]);

        const borrowFactory = createFactory({
            validate: vi.fn(res => {
                if (throwingIds.has(res.id)) {
                    throw new Error("validate boom");
                }

                return !invalidIds.has(res.id);
            })
        });

        const borrowPool = new ResourcePool(borrowFactory, { min: 0, max: 1, testOnBorrow: true });

        // id 1 fails validation -> destroyed -> id 2 throws -> destroyed -> id 3 passes and is returned
        const b1 = await borrowPool.acquire();
        expect(b1.id).toBe(3);
        expect(borrowFactory.validate).toHaveBeenCalledTimes(3);
        expect(borrowFactory.destroy).toHaveBeenCalledTimes(2);
        await borrowPool.release(b1);

        // id 3 remains valid on subsequent borrow
        const b2 = await borrowPool.acquire();
        expect(b2.id).toBe(3);
        await borrowPool.release(b2);

        await borrowPool.drain();
        await borrowPool.clear();

        const returnFactory = createFactory({
            validate: vi.fn(res => res.id !== 1)
        });
        const returnPool = new ResourcePool(returnFactory, { min: 0, max: 2, testOnReturn: true });
        const r1 = await returnPool.acquire();
        await returnPool.release(r1);
        await returnPool.drain();

        expect(returnFactory.destroy).toHaveBeenCalledWith(r1);
    });

    test("evicts idle resources with softIdleTimeoutMillis, idleTimeoutMillis, and custom evictor", async () => {
        vi.useFakeTimers();

        const factory = createFactory();
        const pool = new ResourcePool(factory, {
            min: 1,
            max: 2,
            softIdleTimeoutMillis: 100,
            idleTimeoutMillis: 300,
            evictionRunIntervalMillis: 50,
            numTestsPerEvictionRun: 2
        });

        const r1 = await pool.acquire();
        const r2 = await pool.acquire();
        await pool.release(r1);
        await pool.release(r2);

        expect(pool.available).toBe(2);

        // Past softIdleTimeoutMillis (100ms): evicts down to min (1)
        await vi.advanceTimersByTimeAsync(150);
        expect(pool.available).toBe(1);

        // Past idleTimeoutMillis (300ms): evicts remaining resource, then _ensureMinimum recreates min (1)
        await vi.advanceTimersByTimeAsync(200);
        expect(factory.destroy).toHaveBeenCalledTimes(2);

        await pool.drain();
        await pool.clear();

        const customEvictor = {
            evict: vi.fn(() => true)
        };
        const customPool = new ResourcePool(createFactory(), {
            min: 0,
            max: 1,
            evictionRunIntervalMillis: 40,
            evictor: customEvictor
        });

        const c1 = await customPool.acquire();
        await customPool.release(c1);

        await vi.advanceTimersByTimeAsync(50);
        expect(customEvictor.evict).toHaveBeenCalled();
        expect(customPool.available).toBe(0);

        await customPool.drain();
        await customPool.clear();
    });

    test("drain blocks new acquires and waits for pending and borrowed resources before clear", async () => {
        let resolveCreate;
        const factory = createFactory({
            create: vi.fn(
                () =>
                    new Promise(resolve => {
                        resolveCreate = () => resolve({ id: 99 });
                    })
            )
        });

        const pool = new ResourcePool(factory, { min: 0, max: 1 });
        const acquirePromise = pool.acquire();
        const drainPromise = pool.drain();

        await expect(pool.acquire()).rejects.toMatchObject({
            name: "PoolError",
            message: "Pool is draining and cannot accept work"
        });

        resolveCreate();
        const res = await acquirePromise;
        await pool.release(res);

        await drainPromise;
        await pool.clear();

        expect(factory.destroy).toHaveBeenCalledWith(res);
        expect(pool.size).toBe(0);
    });

    test("rejects ready() when initial resource creation fails", async () => {
        const createErr = new Error("open failed");
        const pool = new ResourcePool(
            createFactory({
                create: vi.fn(async () => {
                    throw createErr;
                })
            }),
            { min: 1, max: 1, autostart: false }
        );
        const errors = [];

        pool.on(PoolEvents.factoryCreateError, err => errors.push(err));

        const readyPromise = pool.ready();
        pool.start();

        await expect(readyPromise).rejects.toBe(createErr);
        expect(errors).toEqual([createErr]);

        await pool.drain();
        await pool.clear();
    });
});
