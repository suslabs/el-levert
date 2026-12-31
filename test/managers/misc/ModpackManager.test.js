import { afterEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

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
    const ModpackManager = (await import("../../../src/managers/misc/ModpackManager.js")).default;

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

        manager.unload();
        expect(manager.guilds.size).toBe(0);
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

        await expect(
            loadManager({
                nfu: { title: "Nomifactory CEu", guilds: ["*"] },
                susy: { title: "Supersymmetry", guilds: ["*"] }
            })
        ).rejects.toThrow("Default modpack (*) is set up for both Nomifactory CEu and Supersymmetry");
    });

    test("uses the wildcard pack as a fallback while letting explicit guilds override it", async () => {
        runtime = await createCommandRuntime({
            modpacks: {
                nfu: { title: "Nomifactory CEu", guilds: ["*", "guild-1"] },
                susy: { title: "Supersymmetry", guilds: ["guild-3"] }
            }
        });

        const manager = runtime.client.modpackManager;

        expect(manager.getForGuild("guild-1").name).toBe("nfu");
        expect(manager.getForGuild("guild-3").name).toBe("susy");
        expect(manager.getForGuild("other-guild").name).toBe("nfu");
        expect(manager.getForGuild(null).name).toBe("nfu");
    });

    test("loads every mode after respecting the server's retry delay", async () => {
        const expertRequests = [];

        server = await createHttpStubServer({
            "GET /normal.json": () => ({ json: questbook }),
            "GET /expert.json": () => {
                expertRequests.push(performance.now());

                return expertRequests.length === 1
                    ? { statusCode: 503, headers: { "Retry-After": "1" } }
                    : { json: questbook };
            }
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

        const book = manager.getForGuild("guild-1").sources.get("questbook");

        expect(book.get("1", "normal").title).toBe("Iron Age");
        expect(book.get("1", "expert").title).toBe("Iron Age");
        expect(expertRequests).toHaveLength(2);
        const [first, second] = expertRequests;
        expect(second - first).toBeGreaterThanOrEqual(0.9 * Util.durationMillis.second);
        expect(server.state.requests.map(request => request.pathname)).toEqual([
            "/normal.json",
            "/expert.json",
            "/expert.json"
        ]);
    });

    test("rejects a truncated GitHub listing before downloading quest files", async () => {
        const treePath = "/owner/pack/git/trees/main";
        server = await createHttpStubServer({
            [treePath]: () => ({
                json: { tree: [{ type: "blob", path: "quests/Quests/1.json" }], truncated: true }
            })
        });

        runtime = await createCommandRuntime();
        const error = vi.spyOn(runtime.client.logger, "error");
        const manager = await loadManager({
            pack: {
                title: "Test Pack",
                guilds: ["guild-1"],
                questbook: {
                    repo: "owner/pack",
                    branch: "main",
                    folder: "quests",
                    lang: "en_us.lang",
                    apiBase: server.url,
                    rawBase: server.url
                }
            }
        });

        expect(manager.getForGuild("guild-1").sources.get("questbook")).toBeNull();
        expect(server.state.requests.map(request => request.pathname)).toEqual([treePath]);
        expect(error).toHaveBeenCalledWith(
            "Couldn't load the Test Pack questbook (ModpackError: Incomplete questbook file listing for owner/pack)."
        );
    });

    test.each([
        { statusCode: 404, attempts: 1 },
        { statusCode: 503, attempts: 3 },
        { statusCode: 429, headers: { "Retry-After": "60" }, attempts: 1 }
    ])("drops a questbook after $attempts failed HTTP $statusCode requests and keeps the pack", async failure => {
        server = await createHttpStubServer({ "/normal.json": () => failure });

        runtime = await createCommandRuntime();
        const error = vi.spyOn(runtime.client.logger, "error");

        const manager = await loadManager({
            nfu: {
                title: "Test Pack",
                guilds: ["guild-1"],
                recipes: { searchUrls: [`${server.url}/search`], shotUrl: "x", siteUrl: "y" },
                questbook: { normal: `${server.url}/normal.json` }
            }
        });

        const pack = manager.getForGuild("guild-1");

        expect(pack.sources.get("questbook")).toBeNull();
        expect(pack.sources.get("recipes")).not.toBeNull();
        expect(server.state.requests).toHaveLength(failure.attempts);
        expect(error).toHaveBeenCalledWith(expect.stringContaining("Couldn't load the Test Pack questbook"));
    });
});
