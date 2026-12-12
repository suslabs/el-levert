import { afterEach, beforeEach, describe, expect, test } from "vitest";

import Util from "../../../src/util/Util.js";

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
    msg = createCommandMessage("%reminder list");
    await runtime.client.reminderManager.add(msg.author.id, Date.now() + Util.durationMillis.minute, "Pay rent", false);
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("reminder list command", () => {
    test("lists reminders from the real database", async () => {
        const command = getCommand(runtime, "reminder");
        const out = await renderCommandReply(runtime, command, "list", { msg });

        expect(out.content).toContain("Your reminders");
        expect(out.embeds).toHaveLength(1);

        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 20 });
        const dump = await renderCommandReply(runtime, command, "all", { msg });
        const [file] = dump.files;
        expect(file.name).toBe("reminders.txt");
        expect(file.attachment.toString()).toContain("Pay rent");
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;
    let msg;

    beforeEach(async () => {
        runtime = await createCommandRuntime({
            loadVMs: false
        });
        msg = createCommandMessage("%reminder list");
    });

    afterEach(async () => {
        await cleanupRuntime(runtime);
    });

    describe("reminder list command branches", () => {
        test("covers empty and populated reminder output", async () => {
            const command = getCommand(runtime, "reminder");

            await expect(renderCommandContent(runtime, command, "list", { msg })).resolves.toBe(
                ":information_source: You have **no** reminders."
            );

            const now = Date.now();
            await runtime.client.reminderManager.add(
                msg.author.id,
                now + Util.durationMillis.minute,
                "first reminder",
                false
            );
            await runtime.client.reminderManager.add(
                msg.author.id,
                now + 2 * Util.durationMillis.minute,
                "second reminder",
                false
            );

            const out = await renderCommandReply(runtime, command, "list", { msg });

            expect(out.content).toBe(":information_source: Your reminders:");
            expect(out.embeds).toHaveLength(1);
            expect(out.embeds[0].description).toContain("1. On ");
            expect(out.embeds[0].description).toContain("2. On ");
        });
    });
});
