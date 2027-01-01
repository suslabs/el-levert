import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

let runtime;
let Handler;
let ExampleHandler;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            commands: {
                minResponseTime: 20,
                globalTimeLimit: 40
            }
        }
    });

    ({ default: Handler } = await import("../../src/handlers/Handler.js"));
    ExampleHandler = class ExampleHandler extends Handler {
        static $name = "exampleHandler";

        load() {
            return "loaded";
        }

        unload() {
            return "unloaded";
        }

        execute(value) {
            return value;
        }

        delete() {
            return true;
        }
    };
});

afterEach(async () => {
    vi.useRealTimers();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("Handler", () => {
    test("validates names and wraps lifecycle methods", async () => {
        expect(
            () =>
                new (class extends Handler {
                    execute() {}
                })()
        ).toThrow("must have a name");

        const handler = new ExampleHandler(true);
        expect(handler.load()).toBe("loaded");
        expect(handler.unload()).toBe("unloaded");
        expect(handler.execute("ok")).toBe("ok");
        expect(handler.delete()).toBe(true);
        expect(await handler.resubmit("ok")).toBe(true);
    });

    test("default resubmission waits for deletion before executing with the same message", async () => {
        const calls = [];
        class EditHandler extends ExampleHandler {
            async delete(msg) {
                await Promise.resolve();
                calls.push(["delete", this, msg]);
                return false;
            }

            execute(msg) {
                calls.push(["execute", this, msg]);
                return true;
            }
        }

        const handler = new EditHandler();
        const { resubmit } = handler;
        const message = { id: "edited" };

        expect(await resubmit(message)).toBe(true);
        expect(calls).toEqual([
            ["delete", handler, message],
            ["execute", handler, message]
        ]);
    });

    test("short-circuits disabled handlers and applies response delays", async () => {
        vi.useFakeTimers();

        const handler = new ExampleHandler(false, {
            commands: {
                minResponseTime: -1,
                globalTimeLimit: -1
            }
        });
        expect(handler.execute("ignored")).toBe(false);
        expect(handler.delete()).toBe(false);

        const enabled = new ExampleHandler(true);

        const firstDelay = enabled._addDelay(Number.NaN);
        await vi.advanceTimersByTimeAsync(20);
        await firstDelay;

        const secondDelay = enabled._addDelay(5);
        await vi.advanceTimersByTimeAsync(15);
        await secondDelay;
    });

    test("reads priority and handlesMessages from static defaults and allows option overrides", () => {
        class MetaHandler extends Handler {
            static $name = "metaHandler";
            static priority = 3;
            static handlesMessages = true;

            execute() {}
        }

        const defaults = new MetaHandler(true);
        expect(defaults.priority).toBe(3);
        expect(defaults.handlesMessages).toBe(true);

        const overridden = new MetaHandler(true, { priority: -2, handlesMessages: false });
        expect(overridden.priority).toBe(-2);
        expect(overridden.handlesMessages).toBe(false);
    });
});
