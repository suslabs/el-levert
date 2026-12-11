import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { cleanupRuntime, createCommandRuntime, getCommand, renderCommandReply } from "../../helpers/commandHarness.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("stoik command", () => {
    test("requires an equation and renders balance information", async () => {
        const command = getCommand(runtime, "stoik");

        const usage = await renderCommandReply(runtime, command, "");
        expect(usage.content).toContain("<reactants> -> <products>");

        const out = await renderCommandReply(runtime, command, "H2 + O2 -> H2O");
        expect(out.content).toContain("balanced");
        expect(out.embeds).toHaveLength(1);
        const lines = out.embeds[0].description.split("\n");

        expect(lines[0]).toBe("```lua");
        expect(lines[1]).toBe("Reactants│Products│Balanced");
        expect(lines[2]).toBe("─────────┼────────┼────────");
        expect(lines.at(-1)).toBe("```");
    });
});
