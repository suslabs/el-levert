import { afterEach, describe, expect, test, vi } from "vitest";

import "../../../setupGlobals.js";

import Util from "../../../src/util/Util.js";

import { createDiscordMessage } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;
let context;

async function createContext(options = {}) {
    runtime = await createRuntime({
        loadManagers: true,
        config: {
            features: {
                eval: true,
                vmInspector: false
            },
            vm: {
                memLimit: options.memLimit ?? 64,
                timeLimit: options.timeLimit ?? 500
            }
        }
    });

    const EvalContext = (await import("../../../src/vm/isolated-vm/context/EvalContext.js")).default;
    const { memLimit, timeLimit } = runtime.client.tagVM;

    context = new EvalContext({ memLimit, timeLimit });

    await context.getIsolate({
        msg: createDiscordMessage("event loop test")
    });

    return context;
}

afterEach(async () => {
    context?.dispose();
    context = null;

    await cleanupRuntime(runtime);
    runtime = null;
});

describe("EvalContext event loop", () => {
    test("awaits a timeout-backed promise and passes timeout arguments", async () => {
        const evalContext = await createContext();

        await expect(
            evalContext.runScript(`
                new Promise(resolve => {
                    setTimeout((left, right) => resolve(left + ":" + right), 5, "alpha", "beta");
                })
            `)
        ).resolves.toEqual(["alpha:beta", null]);
    });

    test("clears timeouts before they run", async () => {
        const evalContext = await createContext();

        await expect(
            evalContext.runScript(`
                new Promise(resolve => {
                    let value = "kept";
                    const id = setTimeout(() => {
                        value = "changed";
                    }, 5);

                    clearTimeout(id);
                    setTimeout(() => resolve(value), 15);
                })
            `)
        ).resolves.toEqual(["kept", null]);
    });

    test("runs intervals until cleared", async () => {
        const evalContext = await createContext();

        await expect(
            evalContext.runScript(`
                new Promise(resolve => {
                    let count = 0;
                    const id = setInterval(() => {
                        count += 1;

                        if (count === 3) {
                            clearInterval(id);
                            resolve(count);
                        }
                    }, 2);
                })
            `)
        ).resolves.toEqual([3, null]);
    });

    test("supports nested timers and promise microtasks between timer turns", async () => {
        const evalContext = await createContext();

        await expect(
            evalContext.runScript(`
                new Promise(resolve => {
                    const events = [];

                    setTimeout(() => {
                        events.push("timeout");
                        Promise.resolve().then(() => events.push("microtask"));
                        setTimeout(() => resolve(events.join(",")), 5);
                    }, 5);
                })
            `)
        ).resolves.toEqual(["timeout,microtask", null]);
    });

    test("cancels pending host timeouts and intervals on dispose", async () => {
        const evalContext = await createContext();
        const delay = Util.durationMillis.minute;

        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });

        try {
            const initial = vi.getTimerCount();

            await expect(
                evalContext.runScript(`
                    setTimeout(() => {}, ${delay});
                    setInterval(() => {}, ${delay});
                    "scheduled";
                `)
            ).resolves.toEqual(["scheduled", null]);

            expect(vi.getTimerCount()).toBe(initial + 2);

            evalContext.dispose();

            expect(vi.getTimerCount()).toBe(initial);
            expect(evalContext.eventLoop).toBeUndefined();
        } finally {
            vi.useRealTimers();
        }
    });

    test("validates timer callbacks", async () => {
        const evalContext = await createContext();

        await expect(evalContext.runScript("setTimeout('nope', 1)")).resolves.toEqual([
            undefined,
            expect.objectContaining({
                name: "TypeError"
            })
        ]);
    });

    test("cleans up timeout callback storage after thrown callback and avoids 1ms overflow on Infinity delay", async () => {
        const evalContext = await createContext();

        await expect(
            evalContext.runScript(`
                new Promise(resolve => {
                    let runs = 0;
                    let hugeFired = false;

                    const id = setTimeout(() => {
                        runs += 1;
                        throw new Error("timer failure");
                    }, 1);

                    const hugeId = setTimeout(() => {
                        hugeFired = true;
                    }, Infinity);

                    setTimeout(() => {
                        try {
                            globalThis.__timers_execute(id);
                        } catch {}

                        clearTimeout(hugeId);
                        resolve(runs + ":" + hugeFired);
                    }, 25);
                })
            `)
        ).resolves.toEqual(["1:false", null]);
    });

    test("times out an infinite loop inside setTimeout without freezing the host", async () => {
        const evalContext = await createContext({ timeLimit: 100 });

        const [, err] = await evalContext.runScript(`
            new Promise(() => {
                setTimeout(() => {
                    while (true) {}
                }, 5);
            })
        `);

        expect(err).toBeDefined();
        expect(evalContext.aborted || err.message.includes("timed out")).toBe(true);
    }, 10000);

    test("caps active pending timers and stops timers immediately on abort", async () => {
        const evalContext = await createContext({ timeLimit: 5000 });
        const EventLoop = (await import("../../../src/vm/isolated-vm/context/EventLoop.js")).default;
        const origMax = EventLoop.maxTimers;

        EventLoop.maxTimers = 3;

        try {
            const [, capErr] = await evalContext.runScript(`
                setTimeout(() => {}, 10000);
                setTimeout(() => {}, 10000);
                setTimeout(() => {}, 10000);
                setTimeout(() => {}, 10000);
            `);

            expect(capErr).toBeDefined();
            expect(capErr.message).toContain("Maximum number of active timers exceeded");
        } finally {
            EventLoop.maxTimers = origMax;
        }

        const abortContext = await createContext({ timeLimit: 5000 });
        await abortContext.runScript("setTimeout(() => {}, 60000); setInterval(() => {}, 60000); 'ok';");
        expect(abortContext.eventLoop._pendingTimers.size).toBe(2);

        abortContext.abort(new Error("stopped"));
        expect(abortContext.eventLoop).toBeUndefined();
    });
});
