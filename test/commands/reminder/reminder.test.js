import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: false
    });
    msg = createCommandMessage("%reminder");
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder command", () => {
    test("shows the real reminder subcommand help", async () => {
        const command = getCommand(runtime, "reminder");
        await expect(renderCommandContent(runtime, command, "", { msg })).resolves.toContain(
            "add|edit|info|list|remove|remove_all|restore|skip|snooze"
        );

        const help = await renderCommandReply(runtime, command, "-h", { msg });
        const subcmdsField = help.embeds[0].fields.find(field => field.name === "Subcommands");

        expect(subcmdsField.value).toContain("- **add** `<date>");
        expect(subcmdsField.value).toContain("- **snooze** `[index] <duration>`:");
    });
});
