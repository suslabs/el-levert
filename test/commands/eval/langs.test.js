import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandReply
} from "../../helpers/commandHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        config: {
            features: {
                eval: true,
                otherLangs: false,
                vm2: false
            }
        }
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("eval langs command", () => {
    test("reports only the languages enabled in the real command tree", async () => {
        const command = getCommand(runtime, "eval");
        const out = await renderCommandReply(runtime, command, "langs", {
            msg: createCommandMessage("%eval langs")
        });

        expect(out.content).toContain("Supported languages");
        expect(out.embeds[0].description).toContain("js - **By default**");
        expect(out.embeds[0].description).not.toContain("py");
    });
});
