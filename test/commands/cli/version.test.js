import { afterEach, beforeEach, describe, expect, test } from "vitest";

import version, { commit } from "../../../version.js";

import {
    cleanupRuntime,
    createCommandRuntime,
    getCliCommand,
    executeCliCommand
} from "../../helpers/commandHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false,
        config: {
            features: { cliCommands: true }
        }
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("cli version command", () => {
    test("returns the current bot version", async () => {
        const command = getCliCommand(runtime, "version"),
            out = await executeCliCommand(command, "");

        expect(commit).toMatch(/^[0-9a-f]+$/i);
        expect(out).toContain(version);
        expect(out).toContain(commit);
    });
});
