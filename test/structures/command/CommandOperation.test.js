import { describe, expect, test } from "vitest";

import CommandOperation from "../../../src/structures/command/CommandOperation.js";

import AbortContext from "../../../src/util/misc/AbortContext.js";

describe("CommandOperation", () => {
    test("accepts cancellation once from the actor and aborts the same signal", () => {
        const operation = new CommandOperation("user");
        const signal = operation.signal;

        operation.run(() => {
            expect(AbortContext.getSignal()).toBe(signal);
            expect(operation.requestCancellation("visitor")).toBe(false);
            expect(signal.aborted).toBe(false);
            expect(operation.requestCancellation("user")).toBe(true);
            expect(signal.aborted).toBe(true);
            expect(operation.active).toBe(true);
            expect(operation.requestCancellation("user")).toBe(false);
        });
    });

    test("returns a synchronous result and finishes before returning", () => {
        const operation = new CommandOperation("user");

        const result = operation.run(run => {
            expect(run).toBe(operation);
            expect(run.active).toBe(true);
            expect(() => run.run(() => {})).toThrow("already been started");
            return 42;
        });

        expect(result).toBe(42);
        expect(operation.active).toBe(false);
        expect(() => operation.run(() => {})).toThrow("already been started");
    });

    test("finishes synchronous throws and asynchronous rejections", async () => {
        const syncRun = new CommandOperation("user");
        const asyncRun = new CommandOperation("user");
        const err = new Error("work failed");
        const fail = () => {
            throw err;
        };

        expect(() => syncRun.run(fail)).toThrow(err);
        expect(syncRun.active).toBe(false);

        const pending = asyncRun.run(() => Promise.reject(err));
        expect(asyncRun.active).toBe(true);
        await expect(pending).rejects.toBe(err);
        expect(asyncRun.active).toBe(false);
    });
});
