import { setTimeout as delay } from "node:timers/promises";

import { afterEach, describe, expect, test } from "vitest";

import { ButtonStyle } from "discord.js";

import createHttpStubServer from "../../helpers/httpStubServer.js";
import { createDiscordInteraction, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";
import {
    cleanupRuntime,
    createCommandRuntime,
    executeCommand,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";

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

async function setup(pack = {}) {
    server = await createHttpStubServer({ "GET /normal.json": () => ({ json: questbook }) });

    runtime = await createCommandRuntime({
        loadVMs: false,
        loadHandlers: true,
        modpacks: {
            nfu: {
                title: "Test Pack",
                guilds: ["guild-1"],
                questbook: { normal: `${server.url}/normal.json` },
                ...pack
            }
        }
    });

    return getCommand(runtime, "questbook");
}

describe("questbook command", () => {
    test("shows the server's questbook when the query is missing", async () => {
        const command = await setup();

        await expect(renderCommandContent(runtime, command, "")).resolves.toContain("Questbook: Test Pack");
    });

    test("only answers in servers set up for a modpack with a questbook", async () => {
        const command = await setup();

        for (const guildId of ["guild-2", null]) {
            const msg = createDiscordMessage("%qb steel", { guildId });
            await expect(renderCommandContent(runtime, command, "steel", { msg })).resolves.toBe(
                ":information_source: A questbook isn't set up for this server."
            );
        }
    });

    test("shows a quest by exact name or id with requirements in a field", async () => {
        const command = await setup();
        const renderer = runtime.client.replyDelivery.renderer;

        const out = renderer.render(await executeCommand(command, "steel age"));
        expect(out.content).toBeUndefined();

        expect(Util.first(out.embeds)).toEqual({
            author: { name: "Steel Age (The Beginning)" },
            description: "Make **steel** in the EBF.",
            fields: [{ name: "Requires (AND)", value: "- **1**: Iron Age" }],
            footer: { text: "Test Pack questbook · v13" }
        });

        const byId = renderer.render(await executeCommand(command, "2"));
        expect(Util.first(byId.embeds).author.name).toBe("Steel Age (The Beginning)");

        const bySingleMatch = renderer.render(await executeCommand(command, "stainless"));
        expect(Util.first(bySingleMatch.embeds).author.name).toBe("Stainless Steel (The Beginning)");
    });

    test("lists matches with bullets and buttons that open each quest", async () => {
        const command = await setup();

        const out = await executeCommand(command, "steel", { handler: runtime.client.commandHandler });

        expect(out.content).toBe(":information_source: Found **2** quests. Click one or use `%qb <id>`:");

        const [embed] = out.embeds;
        const lines = embed.description.split("\n");
        expect([...lines].sort()).toEqual([
            "- **2**: Steel Age (The Beginning)",
            "- **3**: Stainless Steel (The Beginning)"
        ]);
        expect(embed.footer.text).toBe("Test Pack questbook · v13");

        const buttons = out.components.flatMap(row => row.toJSON().components);
        expect(buttons.map(button => button.label).sort()).toEqual(["2", "3"]);

        const click = (customId, message, id = "user-1") =>
            createDiscordInteraction(customId, { message, user: createDiscordUser({ id }) });

        const labelOf = button => button.label,
            idOf = label => buttons.find(button => button.label === label).custom_id;

        const other = click(idOf("3"), out, "someone-else");
        await runtime.client.interactionHandler.execute(other);

        expect(Util.first(other.calls)).toEqual(["deferReply", { ephemeral: true }]);
        const privateReply = await other.fetchReply();
        expect(JSON.stringify(privateReply.embeds)).toContain("Stainless Steel (The Beginning)");
        const privateBack = Util.first(Util.first(privateReply.components).toJSON().components);
        const otherBack = click(privateBack.custom_id, privateReply, "someone-else");
        await expect(runtime.client.interactionHandler.execute(otherBack)).resolves.toBe(true);
        expect((await otherBack.fetchReply()).content).toBe(out.content);

        const asker = click(idOf("3"), out);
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
        ).toEqual(["2", "3"]);

        await expect(renderCommandContent(runtime, command, "gap")).resolves.toContain(
            "Found **no** quests matching **gap**."
        );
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
            modpacks: {
                big: { title: "Big Pack", guilds: ["guild-1"], questbook: { normal: `${server.url}/big.json` } }
            }
        });

        const msg = createDiscordMessage("%qb furnace");

        const out = await executeCommand(getCommand(runtime, "questbook"), "furnace", {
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

        const out = await renderCommandReply(runtime, command, "huge quest");

        expect(out.content).toBe("**Huge Quest (The Beginning)**\nTest Pack questbook · v13");
        expect(out.embeds).toBeUndefined();
        expect(out.files.map(file => file.name)).toEqual(["quest.md"]);
        expect(out.files[0].attachment.toString()).toMatch(/^# Huge Quest \(The Beginning\)\n\n\*\*Long\*\* text\./);
    });

    test("uses the same quest export for typed page overflow and bulk output", async () => {
        const command = await setup();
        const renderer = runtime.client.replyDelivery.renderer;
        renderer.setLimits({ embedCharLimit: 50 });

        const page = await executeCommand(command, "steel", { handler: runtime.client.commandHandler });
        const dump = renderer.render(await executeCommand(command, "steel --all"));

        for (const out of [page, dump]) {
            const file = Util.first(out.files);
            expect(file.name).toBe("quests.txt");
            expect(file.attachment.toString()).toContain("- 3: Stainless Steel");
        }

        expect(page.components.flatMap(row => row.toJSON().components)).toHaveLength(2);
        expect(dump.components).toBeUndefined();
    });

    test("numbers quests by the order of their ids so large ids become small numbers", async () => {
        const quests = Object.fromEntries(
            [708057531, 20, 952135, 81].map((id, i) => [`${i}:10`, quest(id, `Quest ${id}`, "Text.", [], {})])
        );

        const lines = {
            "0:10": {
                "lineID:3": 0,
                "properties:10": { "betterquesting:10": { "name:8": "Space" } },
                "quests:9": Object.fromEntries([708057531, 20, 952135, 81].map((id, i) => [`${i}:10`, { "id:3": id }]))
            }
        };

        server = await createHttpStubServer({
            "GET /ids.json": () => ({ json: { "questDatabase:9": quests, "questLines:9": lines } })
        });

        runtime = await createCommandRuntime({
            loadVMs: false,
            modpacks: { pack: { title: "Pack", guilds: ["guild-1"], questbook: { normal: `${server.url}/ids.json` } } }
        });

        const book = runtime.client.modpackManager.getForGuild("guild-1").sources.get("questbook");

        expect(["1", "2", "3", "4"].map(id => book.get(id, "normal").title)).toEqual([
            "Quest 20",
            "Quest 81",
            "Quest 952135",
            "Quest 708057531"
        ]);
        expect(book.get("708057531", "normal")).toBeNull();
    });

    test("ignores --expert in packs without an expert mode", async () => {
        const command = await setup();

        const out = await renderCommandReply(runtime, command, "steel age --expert");
        expect(Util.first(out.embeds).author.name).toBe("Steel Age (The Beginning)");
    });

    test("reports a questbook missing a mode the modpack has", async () => {
        const command = await setup({ modes: ["normal", "expert"] });

        await expect(renderCommandContent(runtime, command, "steel --expert")).resolves.toBe(
            ":warning: The Test Pack questbook has no expert mode."
        );
    });

    test("loads a folder questbook after a quest file connection resets", async () => {
        const folder = "config/betterquesting/DefaultQuests",
            raw = "/raw/owner/pack/main";

        const treePath = "/api/owner/pack/git/trees/main";
        const questPath = `${raw}/${folder}/Quests/3/81.json`;
        let questRequests = 0;

        const questFile = (id, key, prereqs, tasks) => ({
            json: {
                "questID:3": id,
                "preRequisites:11": prereqs,
                "properties:10": { "betterquesting:10": { "name:8": `${key}.title`, "desc:8": `${key}.desc` } },
                "tasks:9": tasks
            }
        });

        server = await createHttpStubServer({
            [treePath]: () => ({
                json: {
                    tree: [
                        { type: "blob", path: `${folder}/QuestLines/3.json` },
                        { type: "blob", path: `${folder}/Quests/3/81.json` },
                        { type: "blob", path: `${folder}/Quests/3/82.json` },
                        { type: "blob", path: "README.md" }
                    ]
                }
            }),
            [`GET ${raw}/${folder}/QuestLines/3.json`]: () => ({
                json: {
                    "lineID:3": 3,
                    "order:3": 3,
                    "properties:10": { "betterquesting:10": { "name:8": "pack.ql.3.title" } },
                    "quests:9": { "0:10": { "id:3": 81 }, "1:10": { "id:3": 82 } }
                }
            }),
            [questPath]: async ({ req, res }) => {
                questRequests++;

                if (questRequests === 1) {
                    req.socket.destroy();
                    return;
                } else if (questRequests === 2) {
                    const partial = '{"questID:3":';
                    res.writeHead(200, { "Content-Type": "application/json", "Content-Length": partial.length + 1 });
                    res.write(partial);
                    await delay(0.03 * Util.durationMillis.second);
                    res.destroy();
                    return;
                }

                return questFile(81, "pack.db.81", [82], {
                    "0:10": {
                        "taskID:8": "bq_standard:retrieval",
                        "requiredItems:9": { "0:10": item("gregtech:meta_item_1", 173) }
                    }
                });
            },
            [`GET ${raw}/${folder}/Quests/3/82.json`]: () => questFile(82, "pack.db.82", [], {}),
            [`GET ${raw}/lang/en_us.lang`]: () => ({
                body: [
                    "# comment",
                    "pack.ql.3.title=§b3 - Moving Mountains",
                    "pack.db.81.title=You know what to do.",
                    "pack.db.81.desc=Make the §6MV components§r.%nAll of them.",
                    "pack.db.82.title=MV Age"
                ].join("\n")
            })
        });

        runtime = await createCommandRuntime({
            loadVMs: false,
            loadHandlers: true,
            modpacks: {
                susy: {
                    title: "Supersymmetry",
                    guilds: ["guild-1"],
                    questbook: {
                        repo: "owner/pack",
                        branch: "main",
                        folder,
                        lang: "lang/en_us.lang",
                        apiBase: `${server.url}/api`,
                        rawBase: `${server.url}/raw`
                    }
                }
            }
        });

        expect(questRequests).toBe(3);
        const requests = server.state.requests.map(request => request.pathname);
        expect(requests.filter(path => path === treePath)).toHaveLength(1);
        expect(requests.filter(path => path === `${raw}/${folder}/Quests/3/82.json`)).toHaveLength(1);

        const command = getCommand(runtime, "questbook");
        const out = await renderCommandReply(runtime, command, "1");
        expect(Util.first(out.embeds)).toEqual({
            author: { name: "You know what to do. (3 - Moving Mountains)" },
            description: "Make the **MV components**.\nAll of them.",
            fields: [{ name: "Requires (AND)", value: "- **2**: MV Age" }],
            footer: { text: "Supersymmetry questbook" }
        });

        const book = runtime.client.modpackManager.getForGuild("guild-1").sources.get("questbook");
        const quest = book.get("1", "normal");
        expect(quest.tasks).toEqual(["retrieval: 1x gregtech:meta_item_1:173"]);

        await expect(renderCommandReply(runtime, command, "you know what")).resolves.toMatchObject({
            embeds: [expect.anything()]
        });
    });

    test("isn't loaded when no modpack has a questbook", async () => {
        runtime = await createCommandRuntime({ modpacks: { nfu: { title: "Test Pack", guilds: ["guild-1"] } } });
        expect(() => getCommand(runtime, "questbook")).toThrow();
    });
});
