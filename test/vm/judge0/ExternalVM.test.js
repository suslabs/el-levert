import { afterEach, describe, expect, test, vi } from "vitest";
import axios from "axios";

import "../../../setupGlobals.js";

vi.mock("../../../src/LevertClient.js", () => ({
    getConfig: () => ({
        otherMemLimit: 64,
        otherTimeLimit: 5
    })
}));

import ExternalVM from "../../../src/vm/judge0/ExternalVM.js";
import VMError from "../../../src/errors/VMError.js";

afterEach(() => {
    vi.restoreAllMocks();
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
