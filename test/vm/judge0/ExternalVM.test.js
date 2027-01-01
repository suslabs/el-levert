import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import axios from "axios";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime, ExternalVM, VMError;

beforeAll(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            vm: {
                otherMemLimit: 64,
                otherTimeLimit: 5
            }
        }
    });

    ExternalVM = (await import("../../../src/vm/judge0/ExternalVM.js")).default;
    VMError = (await import("../../../src/errors/VMError.js")).default;
});

afterEach(() => {
    vi.restoreAllMocks();
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

describe("ExternalVM", () => {
    test("extends VM lifecycle, sends wall_time_limit in seconds, and marks 422 errors for validation formatting", async () => {
        const VM = (await import("../../../src/vm/VM.js")).default;
        const vm = new ExternalVM(true);

        expect(vm).toBeInstanceOf(VM);
        expect(vm.enabled).toBe(true);
        expect(() => vm.load()).not.toThrow();

        const postSpy = vi.spyOn(axios, "post").mockResolvedValueOnce({
            data: { token: "tok-sec" }
        });

        await expect(vm.submit("print(1)", 71)).resolves.toBe("tok-sec");
        expect(postSpy.mock.calls[0][1].wall_time_limit).toBe(0.005);

        postSpy.mockRejectedValueOnce({
            response: {
                status: 422,
                data: { language_id: ["is invalid"] }
            }
        });

        let validationErr;

        try {
            await vm.submit("code", 999);
        } catch (err) {
            validationErr = err;
        }

        expect(validationErr).toBeInstanceOf(VMError);
        expect(validationErr.ref).toEqual({ status: 422, validation: true });
        vm.unload();
    });

    test("aborts in-flight checkCode polling on timeout and unload", async () => {
        const vm = new ExternalVM(true);
        vm.timeLimit = 250;

        let capturedSignal;
        vi.spyOn(axios, "get").mockImplementation((_url, config) => {
            capturedSignal = config.signal;

            return new Promise((_resolve, reject) => {
                config.signal.addEventListener("abort", () => reject(config.signal.reason), { once: true });
            });
        });

        const timeoutPromise = vm.checkCode("tok-timeout");
        await new Promise(resolve => setTimeout(resolve, 250));
        await expect(timeoutPromise).rejects.toThrow("check timed out");
        expect(capturedSignal.aborted).toBe(true);

        const unloadPromise = vm.checkCode("tok-unload");
        await new Promise(resolve => setTimeout(resolve, 250));
        vm.unload();
        await expect(unloadPromise).rejects.toThrow("ExternalVM is unloading");
    });

    test("decodes null Judge0 output fields safely and handles malformed API error bodies", async () => {
        const vm = new ExternalVM();

        vi.spyOn(axios, "get").mockResolvedValueOnce({
            data: {
                stdout: null,
                stderr: null,
                compile_output: Buffer.from("ok").toString("base64")
            }
        });

        await expect(vm.getOutput("tok-1")).resolves.toEqual({
            stdout: "",
            stderr: "",
            compileOutput: "ok"
        });

        vi.spyOn(axios, "post").mockRejectedValueOnce({
            response: {
                status: 500,
                data: { reason: "boom" }
            }
        });

        await expect(vm.submit("code", 63)).rejects.toThrow(VMError);
    });
});
