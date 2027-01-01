import { afterEach, beforeEach, describe, expect, test } from "vitest";

import version, { commit } from "../../../version.js";

import {
    cleanupRuntime,
    createCommandRuntime,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("version command", () => {
    test("returns the live client version", async () => {
        const command = getCommand(runtime, "version"),
            out = await renderCommandContent(runtime, command, "");

        expect(commit).toMatch(/^[0-9a-f]+$/i);
        expect(out).toContain(version);
        expect(out).toContain(commit);
    });
});
