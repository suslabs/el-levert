import { afterEach, describe, expect, test } from "vitest";

import { ButtonStyle } from "discord.js";

import createHttpStubServer from "../../helpers/httpStubServer.js";
import { createDiscordInteraction, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createCommandRuntime, executeCommand, getCommand } from "../../helpers/commandHarness.js";

import Util from "../../../src/util/Util.js";

let runtime, server;

afterEach(async () => {
    await cleanupRuntime(runtime);
    await server?.close();

    runtime = null;
    server = null;
});

const item = (id, damage = 0, count = 1) => ({ "Count:3": count, "Damage:2": damage, "OreDict:8": "", "id:8": id });

const quest = (id, name, desc, prereqs, tasks) => ({
    "questID:3": id,
    "preRequisites:11": prereqs,
    "properties:10": { "betterquesting:10": { "name:8": name, "desc:8": desc } },
    "tasks:9": tasks
});

const questbook = {
    "questDatabase:9": {
        "0:10": quest(0, "Iron Age", "Get some iron.", [], {}),
        "1:10": quest(1, "§6Steel Age", "Make §asteel§r in the EBF.", [0], {
            "0:10": {
                "taskID:8": "bq_standard:retrieval",
                "requiredItems:9": { "0:10": item("gregtech:meta_ingot", 324, 16) }
            }
        }),
        "2:10": quest(2, "Stainless Steel", "Upgrade your steel.", [1], {}),
        "4:10": quest(4, "Huge Quest", "§6Long§r text. ".repeat(500), [], {}),
        "3:10": quest(3, "Gap", "Unused gap quest.", [], {})
    },
    "questLines:9": {
        "0:10": {
            "lineID:3": 0,
            "properties:10": { "betterquesting:10": { "name:8": "The Beginning" } },
            "quests:9": { "0:10": { "id:3": 0 }, "1:10": { "id:3": 1 }, "2:10": { "id:3": 2 }, "3:10": { "id:3": 4 } }
        }
    },
    "questSettings:10": { "betterquesting:10": { "pack_name:8": "Test Pack", "pack_version:3": 13 } }
};

async function setup() {
    server = await createHttpStubServer({ "GET /normal.json": () => ({ json: questbook }) });

    runtime = await createCommandRuntime({
        loadVMs: false,
        loadHandlers: true,
        questbooks: { NFU: { title: "Test Pack", urls: { normal: `${server.url}/normal.json` } } }
    });

    return getCommand(runtime, "questbook");
}

describe("questbook command", () => {
    test("lists the questbooks when arguments are missing", async () => {
        const command = await setup();

        await expect(executeCommand(command, "")).resolves.toContain("`nfu` (Test Pack)");
        await expect(executeCommand(command, "nfu")).resolves.toContain("`nfu` (Test Pack)");
    });

    test("shows a quest by exact name or id with requirements in a field", async () => {
        const command = await setup();
        const { renderer } = runtime.client.replyDelivery;

        const out = renderer.render(await executeCommand(command, "NFU steel age"));
        expect(out.content).toBeUndefined();

        expect(Util.first(out.embeds)).toEqual({
            author: { name: "Steel Age (The Beginning)" },
            description: "Make **steel** in the EBF.",
            fields: [{ name: "Requires (AND)", value: "- **0**: Iron Age" }],
            footer: { text: "Test Pack questbook · v13" }
        });

        const byId = renderer.render(await executeCommand(command, "nfu 1"));
        expect(Util.first(byId.embeds).author.name).toBe("Steel Age (The Beginning)");

        const bySingleMatch = renderer.render(await executeCommand(command, "nfu stainless"));
        expect(Util.first(bySingleMatch.embeds).author.name).toBe("Stainless Steel (The Beginning)");
    });

    test("lists matches with bullets and buttons that open each quest", async () => {
        const command = await setup();

        const out = await executeCommand(command, "nfu steel", { handler: runtime.client.commandHandler });

        expect(out.content).toBe(":information_source: Found **2** quests. Click one or use `%qb nfu <id>`:");

        const [embed] = out.embeds;
        const lines = embed.description.split("\n");
        expect([...lines].sort()).toEqual([
            "- **1**: Steel Age (The Beginning)",
            "- **2**: Stainless Steel (The Beginning)"
        ]);
        expect(embed.footer.text).toBe("Test Pack questbook · v13");

        const buttons = out.components.flatMap(row => row.toJSON().components);
        expect(buttons.map(button => button.label).sort()).toEqual(["1", "2"]);

        const click = (customId, message, id = "user-1") =>
            createDiscordInteraction(customId, { message, user: createDiscordUser({ id }) });

        const labelOf = button => button.label,
            idOf = label => buttons.find(button => button.label === label).custom_id;

        const other = click(idOf("2"), out, "someone-else");
        await runtime.client.interactionHandler.execute(other);

        expect(Util.first(other.calls)).toEqual(["deferReply", { ephemeral: true }]);
        const privateReply = await other.fetchReply();
        expect(JSON.stringify(privateReply.embeds)).toContain("Stainless Steel (The Beginning)");
        const privateBack = Util.first(Util.first(privateReply.components).toJSON().components);
        const otherBack = click(privateBack.custom_id, privateReply, "someone-else");
        await expect(runtime.client.interactionHandler.execute(otherBack)).resolves.toBe(true);
        expect((await otherBack.fetchReply()).content).toBe(out.content);

        const asker = click(idOf("2"), out);
        await runtime.client.interactionHandler.execute(asker);

        const shown = await asker.fetchReply();
        const [backRow] = shown.components.map(row => row.toJSON().components);

        expect(JSON.stringify(shown.embeds)).toContain("Stainless Steel (The Beginning)");
        expect(shown.content).toBe("");
        expect(backRow.map(labelOf)).toEqual(["Back"]);
        expect(Util.first(backRow).style).toBe(ButtonStyle.Primary);

        const back = click(Util.first(backRow).custom_id, shown);
        await runtime.client.interactionHandler.execute(back);

        const list = await back.fetchReply();
        expect(list.content).toBe(out.content);
        expect(
            list.components
                .flatMap(row => row.toJSON().components)
                .map(labelOf)
                .sort()
        ).toEqual(["1", "2"]);

        await expect(executeCommand(command, "nfu gap")).resolves.toContain("Found **no** quests matching **gap**.");
    });

    test("paginates more than one page of matches and keeps the quest buttons", async () => {
        const quests = Object.fromEntries(
            Array.from({ length: 12 }, (_, i) => [`${i}:10`, quest(i, `Furnace ${i}`, "Hot.", [], {})])
        );

        const lines = {
            "0:10": {
                "lineID:3": 0,
                "properties:10": { "betterquesting:10": { "name:8": "Genesis" } },
                "quests:9": Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i}:10`, { "id:3": i }]))
            }
        };

        server = await createHttpStubServer({
            "GET /big.json": () => ({ json: { "questDatabase:9": quests, "questLines:9": lines } })
        });

        runtime = await createCommandRuntime({
            loadVMs: false,
            loadHandlers: true,
            questbooks: { big: { title: "Big Pack", urls: { normal: `${server.url}/big.json` } } }
        });

        const msg = createDiscordMessage("%qb big furnace");

        const out = await executeCommand(getCommand(runtime, "questbook"), "big furnace", {
            msg,
            handler: runtime.client.commandHandler
        });

        const rows = out.components.map(row =>
            row.toJSON().components.map(button => button.label ?? button.emoji?.name)
        );

        expect(out.content).toContain("Found **12** quests.");
        expect(rows).toHaveLength(3);
        expect(rows[0]).toHaveLength(5);
        expect(rows[1]).toHaveLength(5);
        expect(rows[2]).toContain("1 / 2");

        const press = async (customId, message) => {
            const interaction = createDiscordInteraction(customId, { user: msg.author, message });

            await runtime.client.interactionHandler.execute(interaction);
            return await interaction.fetchReply();
        };

        const firstButton = Util.first(out.components.map(row => row.toJSON().components).flat());

        const shown = await press(firstButton.custom_id, out),
            backButton = Util.first(Util.first(shown.components).toJSON().components);

        const list = await press(backButton.custom_id, shown),
            listRows = list.components.map(row =>
                row.toJSON().components.map(button => button.label ?? button.emoji?.name)
            );

        expect(listRows).toHaveLength(3);
        expect(listRows[2]).toContain("1 / 2");
    });

    test("sends quests too long for an embed as a file with the title outside", async () => {
        const command = await setup();

        const view = await executeCommand(command, "nfu huge quest");
        const out = runtime.client.replyDelivery.renderer.render(view);

        expect(out.content).toBe("**Huge Quest (The Beginning)**\nTest Pack questbook · v13");
        expect(out.embeds).toBeUndefined();
        expect(out.files.map(file => file.name)).toEqual(["quest.md"]);
        expect(out.files[0].attachment.toString()).toMatch(/^# Huge Quest \(The Beginning\)\n\n\*\*Long\*\* text\./);
    });

    test("uses the same quest export for typed page overflow and bulk output", async () => {
        const command = await setup();
        const { renderer } = runtime.client.replyDelivery;
        renderer.setLimits({ embedCharLimit: 50 });

        const page = await executeCommand(command, "nfu steel", { handler: runtime.client.commandHandler });
        const dump = renderer.render(await executeCommand(command, "nfu steel --all"));

        for (const out of [page, dump]) {
            const file = Util.first(out.files);
            expect(file.name).toBe("quests.txt");
            expect(file.attachment.toString()).toContain("- **2**: Stainless Steel");
        }

        expect(page.components.flatMap(row => row.toJSON().components)).toHaveLength(2);
        expect(dump.components).toBeUndefined();
    });

    test("reports unknown questbooks and missing modes", async () => {
        const command = await setup();

        await expect(executeCommand(command, "gtnh steel")).resolves.toContain('Unknown questbook "gtnh"');
        await expect(executeCommand(command, "nfu steel --expert")).resolves.toContain(
            "The Test Pack questbook has no expert mode"
        );
    });

    test("isn't loaded when no questbooks are configured", async () => {
        runtime = await createCommandRuntime({ loadVMs: false });
        expect(() => getCommand(runtime, "questbook")).toThrow();
    });
});
