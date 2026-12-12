import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    executeCommand,
    renderCommandReply
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction } from "../../helpers/discordStubs.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    await addTag(runtime, "alpha", "first second third fourth");
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag fullsearch command", () => {
    test("full-searches tag bodies through the real database", async () => {
        const command = getCommand(runtime, "tag");
        const out = await renderCommandReply(runtime, command, "fullsearch second");

        expect(out.content).toContain("matching tag");
        expect(out.embeds).toHaveLength(1);
    });

    test("excludes hidden and binary tags from fullsearch", async () => {
        const command = getCommand(runtime, "tag");

        await addTag(runtime, "hiddenone", "second hidden body");
        const hiddenTag = await runtime.client.tagManager.fetch("hiddenone");
        await runtime.client.tagManager.hide(hiddenTag);

        const out = await renderCommandReply(runtime, command, "fullsearch second");
        expect(out.content).toContain("Found **1** matching tag");
        expect(out.embeds[0].description).toContain("alpha");
        expect(out.embeds[0].description).not.toContain("hiddenone");
    });

    test("renders the last page outside the initial search window", async () => {
        for (let i = 0; i < 6; i++) {
            await addTag(runtime, `match_${i}`, `This body contains second and item ${i}`);
        }

        const command = getCommand(runtime, "tag");
        const handler = runtime.client.commandHandler;
        const msg = createCommandMessage("%tag query second --limit 1");
        const sent = await executeCommand(command, "query second --limit 1", { handler, msg });

        expect(sent.content).toContain("Found **7** matching tags");
        const [row] = sent.components;
        const last = row.toJSON().components.find(button => button.custom_id.startsWith("page:last:"));
        const interaction = createDiscordInteraction(last.custom_id, { user: msg.author, message: sent });
        await expect(runtime.client.interactionHandler.execute(interaction)).resolves.toBe(true);

        const updated = await interaction.fetchReply();
        const [embed] = updated.embeds;
        expect(embed.description).toMatch(/^7\. /);
        expect(embed.description).toContain("second");
    });
});
