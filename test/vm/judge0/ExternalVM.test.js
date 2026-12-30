import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import axios from "axios";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime, ExternalVM, VMError;

beforeAll(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            otherMemLimit: 64,
            otherTimeLimit: 5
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
