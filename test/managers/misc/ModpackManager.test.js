import { afterEach, describe, expect, test, vi } from "vitest";

import createHttpStubServer from "../../helpers/httpStubServer.js";
import { cleanupRuntime, createCommandRuntime } from "../../helpers/commandHarness.js";

let runtime, server;

afterEach(async () => {
    await cleanupRuntime(runtime);
    await server?.close();

    runtime = null;
    server = null;
});

const questbook = {
    "questDatabase:9": {
        "0:10": {
            "questID:3": 0,
            "properties:10": { "betterquesting:10": { "name:8": "Iron Age", "desc:8": "Get some iron." } }
        }
    },
    "questLines:9": {
        "0:10": {
            "lineID:3": 0,
            "properties:10": { "betterquesting:10": { "name:8": "The Beginning" } },
            "quests:9": { "0:10": { "id:3": 0 } }
        }
    }
};

async function loadManager(modpacks) {
    const { default: ModpackManager } = await import("../../../src/managers/misc/ModpackManager.js");

    const manager = new ModpackManager(true, modpacks);
    await manager.load();

    return manager;
}

describe("ModpackManager", () => {
    test("is loaded from the modpacks config and maps each server to its pack", async () => {
        runtime = await createCommandRuntime({
            modpacks: {
                NFU: { title: "Nomifactory CEu", guilds: ["guild-1", "guild-2"] },
                susy: { title: "Supersymmetry", guilds: ["guild-3"] }
            }
        });

        const manager = runtime.client.modpackManager;

        expect(manager.getForGuild("guild-1").name).toBe("nfu");
        expect(manager.getForGuild("guild-2")).toBe(manager.getForGuild("guild-1"));
        expect(manager.getForGuild("guild-3").title).toBe("Supersymmetry");
        expect(manager.getForGuild("guild-4")).toBeNull();
        expect(manager.getForGuild(null)).toBeNull();
    });

    test("isn't loaded without modpacks", async () => {
        runtime = await createCommandRuntime();
        expect(runtime.client.modpackManager).toBeUndefined();
    });

    test("refuses a server set up for two packs", async () => {
        runtime = await createCommandRuntime();

        await expect(
            loadManager({
                nfu: { title: "Nomifactory CEu", guilds: ["guild-1"] },
                susy: { title: "Supersymmetry", guilds: ["guild-1"] }
            })
        ).rejects.toThrow("Server guild-1 is set up for both Nomifactory CEu and Supersymmetry");
    });

    test("loads every questbook mode of a pack", async () => {
        server = await createHttpStubServer({
            "GET /normal.json": () => ({ json: questbook }),
            "GET /expert.json": () => ({ json: questbook })
        });

        runtime = await createCommandRuntime();

        const manager = await loadManager({
            nfu: {
                title: "Test Pack",
                guilds: ["guild-1"],
                modes: ["normal", "expert"],
                questbook: { normal: `${server.url}/normal.json`, expert: `${server.url}/expert.json` }
            }
        });

        const book = manager.getForGuild("guild-1").questbook;

        expect(book.get("1", "normal").title).toBe("Iron Age");
        expect(book.get("1", "expert").title).toBe("Iron Age");
    });

    test("drops a questbook that fails to load and keeps the rest of the pack", async () => {
        server = await createHttpStubServer({
            "GET /normal.json": () => ({ json: questbook }),
            "GET /expert.json": () => ({ statusCode: 500 })
        });

        runtime = await createCommandRuntime();
        const error = vi.spyOn(runtime.client.logger, "error");

        const manager = await loadManager({
            nfu: {
                title: "Test Pack",
                guilds: ["guild-1"],
                recipes: { searchUrls: [`${server.url}/search`], shotUrl: "x", siteUrl: "y" },
                questbook: { normal: `${server.url}/normal.json`, expert: `${server.url}/expert.json` }
            }
        });

        const pack = manager.getForGuild("guild-1");

        expect(pack.questbook).toBeNull();
        expect(pack.recipes).not.toBeNull();
        expect(error).toHaveBeenCalledWith("Couldn't load the Test Pack questbook:", expect.any(Error));
    });
});
