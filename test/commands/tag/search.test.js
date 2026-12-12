import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    executeCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction } from "../../helpers/discordStubs.js";

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    await addTag(runtime, "alpha", "one");
    await addTag(runtime, "alpine", "two");
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag search command", () => {
    test("searches tag names through the real fuzzy search path", async () => {
        const command = getCommand(runtime, "tag");
        const out = await renderCommandReply(runtime, command, "search alp 2");

        const content = out.content;
        expect(content).toContain("similar tag");
        expect(content).toContain("alpha");
    });

    test("does not return hidden tags in search", async () => {
        const command = getCommand(runtime, "tag");

        const alpha = await runtime.client.tagManager.fetch("alpha");
        await runtime.client.tagManager.hide(alpha);

        const out = await renderCommandContent(runtime, command, "search alpha 2");
        expect(out).toContain("Found **no** similar tags");
    });

    test("keeps the positional limit when navigating name matches", async () => {
        const command = getCommand(runtime, "tag");
        const handler = runtime.client.commandHandler;
        const msg = createCommandMessage("%tag find alp 1");
        const sent = await executeCommand(command, "find alp 1", { handler, msg });

        const [row] = sent.components;
        const next = row.toJSON().components.find(button => button.custom_id.startsWith("page:next:"));
        const interaction = createDiscordInteraction(next.custom_id, { user: msg.author, message: sent });

        await expect(runtime.client.interactionHandler.execute(interaction)).resolves.toBe(true);
        const updated = await interaction.fetchReply();
        expect(sent.content).toMatch(/\*\*(alpha|alpine)\*\*$/);
        expect(updated.content).toMatch(/\*\*(alpha|alpine)\*\*$/);
        expect(updated.content).not.toBe(sent.content);
    });

    test("finds longer tags matching short query prefix and supports all flag", async () => {
        await addTag(runtime, "ck_base2n", "one");
        await addTag(runtime, "ck_fastgif", "two");

        const command = getCommand(runtime, "tag");
        const out = await renderCommandReply(runtime, command, "search ck all");

        const content = out.content;
        expect(content).toContain("Found **2** similar tags");
        expect(content).toContain("ck\\_base2n");
        expect(content).toContain("ck\\_fastgif");
    });

    test("matches tags at token boundaries and rejects mid-word matches", async () => {
        await addTag(runtime, "ck_base2n", "one");
        await addTag(runtime, "backpack", "two");

        const command = getCommand(runtime, "tag");
        const out = await renderCommandReply(runtime, command, "search ck all");

        const content = out.content;
        expect(content).toContain("ck\\_base2n");
        expect(content).not.toContain("backpack");
    });

    test("tolerates single typos on longer tag names", async () => {
        await addTag(runtime, "ck_font_customemoji", "one");

        const command = getCommand(runtime, "tag");
        const out = await renderCommandReply(runtime, command, "search customemji 5");

        const content = out.content;
        expect(content).toContain("ck\\_font\\_customemoji");
    });
});
