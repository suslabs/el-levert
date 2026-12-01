import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";

import Util from "../../../src/util/Util.js";

import { cleanupRuntime, createCommandRuntime, getCommand } from "../../helpers/commandHarness.js";
import { createDiscordInteraction, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";
import createHttpStubServer from "../../helpers/httpStubServer.js";

const item = { id: "ingotSteel", name: "Steel Ingot", types: ["Blast Furnace"] };
const use = { n: "<b>Steel Plate</b>", t: "Forge Hammer", e: 16, d: 56, x: "LV", i: "Steel Ingot (3)" };
const card = "https://example.test/card.png";
const recipes = Array.from({ length: 12 }, (_, i) => ({
    idx: i + 15,
    type: "Blast Furnace",
    eu: 120,
    dur: 800,
    tier: "MV",
    heat: 1000,
    clean: true,
    ins: `Steel Dust (${i + 1})`,
    outs: "Steel Ingot (1)",
    variants: [{ type: "Alloy Blast Smelter" }]
}));

let runtime, server;
let sequence = 0;

beforeAll(async () => {
    server = await createHttpStubServer({
        "/search": ({ url }) => {
            const query = url.searchParams.get("q"),
                mode = url.searchParams.get("mode");

            switch (query) {
                case "steel navigation":
                    return {
                        json: {
                            item: { id: "steel", name: "Steel" },
                            recipes: [
                                { idx: 0, type: "Furnace", ins: "Iron", outs: "Steel" },
                                { idx: 1, type: "Assembler", ins: "Iron and carbon", outs: "Steel" }
                            ]
                        }
                    };
                case "pex":
                    return { json: { error: "not found", alternatives: [item] } };
                case "steel distillation tower":
                    return {
                        json: {
                            item,
                            recipes: [],
                            machineFilter: "distillation tower",
                            alternatives: [{ name: "Nitrogen", hasMachine: true }, { name: "Steel Plate" }],
                            mode
                        }
                    };
                case "steel cooler":
                    return {
                        json: {
                            item,
                            recipes: [{ type: "Vacuum Freezer", ins: "<b>Hot Steel Ingot</b>", eu: 120, dur: 800 }],
                            machineFilter: "Vacuum Freezer",
                            hotChain: true,
                            mode
                        }
                    };
                case "steel forge hammer":
                    return { json: { item, uses: recipes.map(() => use), machineFilter: "Forge Hammer", mode } };
                case "miner 2": {
                    const recipe = { ...Util.first(recipes), ins: "Steel Dust\n".repeat(600) };
                    return { json: { item, recipes: [recipe], mode } };
                }
                case "steel ingot ebf": {
                    const recipe = { ...Util.first(recipes), itemId: "ingotHotSteel", itemName: "Hot Steel Ingot" };
                    return { json: { item, recipes: [recipe], mode } };
                }
                default:
                    return { json: { item, recipes, uses: [use], mode } };
            }
        },
        "/card": ({ url }) =>
            url.searchParams.get("item") === "ingotHotSteel" ? { statusCode: 503 } : { json: { abs: card } }
    });
    runtime = await createCommandRuntime({ loadHandlers: true });

    const { default: NomiCodexClient } = await import("../../../src/sources/NomiCodexClient.js");
    const { default: HTTPUtil } = await import("../../../src/util/vm/HTTPUtil.js");
    const command = getCommand(runtime, "rp");
    command.source = new NomiCodexClient(HTTPUtil.createAxiosClient({ allowLocalhostRequests: true }), {
        searchUrls: [`${server.url}/search`],
        shotUrl: `${server.url}/card`
    });
});

beforeEach(() => {
    server.state.requests.length = 0;
});

afterAll(async () => {
    try {
        await cleanupRuntime(runtime);
    } finally {
        await server?.close();
    }
});

function buttons(msg) {
    return msg.components.flatMap(row => row.toJSON().components);
}

function params(path) {
    return server.state.requests
        .filter(req => req.pathname === path)
        .map(req => Object.fromEntries(new URLSearchParams(req.search)));
}

async function send(input) {
    const msg = createDiscordMessage(input, { id: `recipe-${++sequence}` });
    const handler = runtime.client.commandHandler;
    await handler.execute(msg);

    const out = handler.getReply(msg);
    expect(out).not.toBeNull();
    expect(out.content).not.toContain("Encountered exception");
    return out;
}

async function press(button, message, user) {
    const interaction = createDiscordInteraction(button.custom_id, { message, user });
    await expect(runtime.client.interactionHandler.execute(interaction)).resolves.toBe(true);
    return await interaction.fetchReply();
}

test("keeps recipe navigation and detail controls independent when another user opens a private view", async () => {
    const out = await send("%rp steel navigation --list --limit 1");
    const handler = runtime.client.interactionHandler;
    const visible = buttons(out);

    expect(out.content).toBe("");
    expect(Util.first(out.embeds).title).toBe("Steel");
    expect(Util.first(out.embeds).description).toContain("Furnace");

    const visitor = createDiscordUser({ id: "visitor" });
    const nextId = visible.find(button => button.custom_id.startsWith("page:next:")).custom_id;
    const next = createDiscordInteraction(nextId, { user: visitor, message: out });

    await expect(handler.execute(next)).resolves.toBe(true);
    const fork = await next.fetchReply();
    expect(Util.first(next.calls)).toEqual(["deferReply", { ephemeral: true }]);
    expect(Util.first(fork.embeds).title).toBe("Steel");
    expect(Util.first(fork.embeds).description).toContain("Assembler");

    const pickId = buttons(fork).find(button => button.label === "2").custom_id;
    const pick = createDiscordInteraction(pickId, { user: visitor, message: fork });
    await expect(handler.execute(pick)).resolves.toBe(true);

    const detail = await pick.fetchReply();
    expect(Util.first(detail.embeds).title).toBe("Steel");
    expect(Util.first(detail.embeds).image.url).toBe(card);
    expect(Util.first(detail.embeds).description).toContain("recipe 2 of 2");

    const back = createDiscordInteraction(Util.first(buttons(detail)).custom_id, { user: visitor, message: detail });
    await expect(handler.execute(back)).resolves.toBe(true);
    expect(Util.first((await back.fetchReply()).embeds).description).toContain("Assembler");

    const ownerDetail = await press(Util.first(visible), out);
    expect(Util.first(ownerDetail.embeds).description).toContain("recipe 1 of 2");
    expect(server.state.requests.map(request => request.pathname)).toEqual(["/search", "/card", "/card"]);
});

test("describes the search options in the default and command help", async () => {
    const out = await send("%rp");
    const embed = Util.first(out.embeds);
    expect(embed.description).toContain("`%rp <item> --uses`");
    expect(embed.description).toContain("`--page <num>`");
    expect(embed.footer).toBeUndefined();

    const help = await send("%rp -help");
    const usage = Util.first(help.embeds).fields.find(field => field.name === "Usage").value;
    expect(usage).toContain(
        "<item> [machine] [--uses] [--expert] [--light] [--list] [--page <num>] [--limit <num>] [--all]"
    );
    expect(params("/search")).toEqual([]);
});

test("opens a numbered use directly with the requested mode and theme", async () => {
    const out = await send("%rp steel ingot --uses 1 --expert --light");
    expect(params("/search")).toEqual([{ q: "steel ingot", mode: "expert", uses: "1" }]);
    expect(params("/card")).toEqual([
        expect.objectContaining({
            item: item.id,
            r: "1",
            mode: "expert",
            view: "uses",
            theme: "light",
            out: "Steel Plate"
        })
    ]);

    const embed = Util.first(out.embeds);
    expect(out.content).toBe("");
    expect(embed.title).toBe("Uses: Steel Ingot");
    expect(embed.image.url).toBe(card);
    expect(embed.description).toContain("Forge Hammer • 16 EU/t • 2.8s");
    expect(embed.footer.text).toBe("NomiFactory CEu 1.7.7 • expert mode");
});

test("keeps the pack footer and shows the visible range on paged uses", async () => {
    const onePage = await send("%rp steel --uses --expert");
    const list = Util.first(onePage.embeds);
    expect(list.description).toBe("`1` makes **Steel Plate** — Forge Hammer • 16 EU/t • 2.8s from **Steel Ingot (3)**");
    expect(list.footer.text).toBe("NomiFactory CEu 1.7.7 • expert mode");
    expect(params("/card")).toEqual([]);

    const first = await send("%rp steel forge hammer --uses --expert --light");
    expect(Util.first(first.embeds).description).toMatch(/… showing 10 of 12$/);
    const next = buttons(first).find(button => button.custom_id.startsWith("page:next:"));
    const second = await press(next, first);
    expect(Util.first(second.embeds).description).toMatch(/… showing 11–12 of 12$/);

    const detail = await press(Util.first(buttons(second)), second);
    expect(Util.first(detail.embeds).image.url).toBe(card);
    expect(Util.first(detail.embeds).description).toContain("_use 11 of 12 • expert mode_");
});

test("preserves the hot ingot step and keeps recipe text when the card request fails", async () => {
    const list = await send("%rp steel cooler --list --expert");
    expect(Util.first(list.embeds).title).toBe("Steel Ingot (Vacuum Freezer)");
    expect(Util.first(list.embeds).description).toContain("Showing the hot ingot — the Vacuum Freezer step.");
    expect(params("/card")).toEqual([]);

    const detail = await send("%rp steel ingot ebf");
    const embed = Util.first(detail.embeds);
    expect(embed.title).toBe("Hot Steel Ingot");
    expect(Util.first(params("/card"))).toMatchObject({ item: "ingotHotSteel", r: "16" });
    expect(embed.description).toContain("from **Steel Dust (1)** → **Steel Ingot (1)**");
    expect(embed.description).toContain("<https://sayaisha.github.io/NomiCodex/?item=ingotSteel>");
    expect(embed.image).toBeUndefined();
});

test("reports missing items, machines, and out-of-range numbers without requesting cards", async () => {
    const missing = await send("%rp pex");
    expect(Util.first(missing.embeds).description).toBe(":mag: No item found for `pex`\nDid you mean: **Steel Ingot**");

    const machine = await send("%rp steel distillation tower --expert");
    expect(Util.first(machine.embeds).description).toContain("These have distillation tower recipes: **Nitrogen**.");

    const outOfRange = await send("%rp steel 13");
    expect(Util.first(outOfRange.embeds).description).toContain("Recipe number must be 1–12.");
    expect(params("/card")).toEqual([]);
});

test("keeps tier numbers, overflow files, and the explicit page and dump options", async () => {
    const detail = await send("%rp miner 2");
    expect(Util.first(params("/search")).q).toBe("miner 2");
    expect(Util.first(detail.embeds).title).toBe("Steel Ingot");
    expect(Util.first(detail.files).attachment.toString()).toContain("from **Steel Dust");

    const list = await send("%rp steel --limit 3 --page 2");
    const embed = Util.first(list.embeds);
    expect(embed.description).toContain("page 2 of 4 (12 recipes)");
    expect(embed.description).toContain("120 EU/t • 40s (MV) • 1000K • cleanroom • also Alloy Blast Smelter");
    expect(
        buttons(list)
            .slice(0, 3)
            .map(button => button.label)
    ).toEqual(["4", "5", "6"]);

    const dump = await send("%rp steel --all");
    expect(dump.content).toBe("");
    expect(Util.first(dump.embeds).title).toBe("Steel Ingot");
    expect(Util.first(dump.embeds).description).toContain("`12` Blast Furnace");
});
