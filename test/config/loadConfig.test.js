import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { repoRoot } from "../helpers/runtimeHarness.js";

let tempRoot;
let originalProjRoot;
let originalProjRootUrl;

async function seedConfigRoot(overrides = {}) {
    await fs.mkdir(path.join(tempRoot, "config"), { recursive: true });
    await fs.mkdir(path.join(tempRoot, "src/config"), { recursive: true });
    await fs.cp(path.join(repoRoot, "src/config/schemas"), path.join(tempRoot, "src/config/schemas"), {
        recursive: true
    });

    const defaults = JSON.parse(await fs.readFile(path.join(repoRoot, "config/config.json"), "utf8"));
    const config = {
        ...defaults,
        ...overrides.config,
        perm: { ...defaults.perm, ...overrides.config?.perm },
        ai: { ...defaults.ai, ...overrides.config?.ai }
    };
    const reactions = {
        ...JSON.parse(await fs.readFile(path.join(repoRoot, "config/reactions.json"), "utf8")),
        ...(overrides.reactions ?? {})
    };
    const modpacks =
        overrides.modpacks ?? JSON.parse(await fs.readFile(path.join(repoRoot, "config/modpacks.json"), "utf8"));

    await fs.writeFile(path.join(tempRoot, "config/config.json"), JSON.stringify(config, null, 4));
    await fs.writeFile(path.join(tempRoot, "config/reactions.json"), JSON.stringify(reactions, null, 4));
    await fs.writeFile(path.join(tempRoot, "config/modpacks.json"), JSON.stringify(modpacks, null, 4));
}

async function loadSeededConfig() {
    globalThis.projRoot = tempRoot;
    globalThis.projRootUrl = pathToFileURL(tempRoot).href;

    vi.resetModules();
    const loadConfig = (await import("../../src/config/loadConfig.js")).loadConfig;

    return await loadConfig(console);
}

beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-config-"));
    originalProjRoot = globalThis.projRoot;
    originalProjRootUrl = globalThis.projRootUrl;
});

afterEach(async () => {
    globalThis.projRoot = originalProjRoot;
    globalThis.projRootUrl = originalProjRootUrl;
    vi.resetModules();
    await fs.rm(tempRoot, { recursive: true, force: true });
});

describe("loadConfig", () => {
    test("loads all config sections through the real loaders", async () => {
        await seedConfigRoot();
        globalThis.projRoot = tempRoot;
        globalThis.projRootUrl = pathToFileURL(tempRoot).href;

        vi.resetModules();
        const { loadConfig } = await import("../../src/config/loadConfig.js");

        const out = await loadConfig(console);
        expect(out).toHaveProperty("config");
        expect(out.config.ai.openrouterThinkingLevel).toBe("high");
        expect(out).toHaveProperty("reactions");
        expect(Object.keys(out.modpacks)).toEqual(["nfu", "susy"]);
        expect(out.modpacks.nfu.guilds[0]).toBe("*");
        expect(out).not.toHaveProperty("auth");
    });

    test("fills in the default modpack modes", async () => {
        await seedConfigRoot({
            modpacks: { susy: { title: "Supersymmetry", guilds: ["*", "123456789012345678"] } }
        });

        const out = await loadSeededConfig();
        expect(out.modpacks.susy.modes).toEqual(["normal"]);
    });

    test("allows model defaults for OpenRouter reasoning", async () => {
        await seedConfigRoot({ config: { ai: { openrouterThinkingLevel: null } } });

        const out = await loadSeededConfig();
        expect(out.config.ai.openrouterThinkingLevel).toBeNull();
    });

    test("rejects an unknown OpenRouter reasoning effort", async () => {
        await seedConfigRoot({ config: { ai: { openrouterThinkingLevel: "maximum" } } });

        await expect(loadSeededConfig()).resolves.toBeNull();
    });

    test("defaults omitted permission policy toggles to false and rejects non-booleans", async () => {
        await seedConfigRoot();

        const configPath = path.join(tempRoot, "config/config.json");
        const raw = JSON.parse(await fs.readFile(configPath, "utf8"));
        delete raw.perm.allowSameLevelManage;
        delete raw.perm.allowSelfManage;
        await fs.writeFile(configPath, JSON.stringify(raw, null, 4));

        const out = await loadSeededConfig();
        expect(out.config.perm.allowSameLevelManage).toBe(false);
        expect(out.config.perm.allowSelfManage).toBe(false);

        await seedConfigRoot({ config: { perm: { allowSameLevelManage: "yes" } } });
        await expect(loadSeededConfig()).resolves.toBeNull();

        await seedConfigRoot({ config: { perm: { allowSelfManage: 1 } } });
        await expect(loadSeededConfig()).resolves.toBeNull();
    });

    test.each([
        ["a non-numeric server id", { title: "Pack", guilds: ["guild-1"] }],
        ["a missing server list", { title: "Pack" }],
        ["an unknown mode", { title: "Pack", guilds: [], modes: ["hard"] }],
        ["only expert mode", { title: "Pack", guilds: [], modes: ["expert"] }],
        ["a recipe source without search urls", { title: "Pack", guilds: [], recipes: { shotUrl: "x", siteUrl: "y" } }],
        [
            "a card timeout that isn't positive",
            {
                title: "Pack",
                guilds: [],
                recipes: { searchUrls: ["x"], shotUrl: "x", siteUrl: "y", cardTimeout: 0 }
            }
        ],
        ["a questbook without a normal mode", { title: "Pack", guilds: [], questbook: { expert: "x" } }],
        [
            "a questbook folder without a lang file",
            { title: "Pack", guilds: [], questbook: { repo: "owner/pack", branch: "main", folder: "quests" } }
        ],
        [
            "a questbook repository that isn't owner/name",
            { title: "Pack", guilds: [], questbook: { repo: "pack", branch: "main", folder: "q", lang: "l" } }
        ],
        [
            "a questbook mixing a repository and mode urls",
            { title: "Pack", guilds: [], questbook: { repo: "o/p", branch: "m", folder: "q", lang: "l", normal: "y" } }
        ],
        ["an unknown questbook field", { title: "Pack", guilds: [], questbook: { normal: "x", urls: {} } }]
    ])("rejects a modpack with %s", async (_, pack) => {
        await seedConfigRoot({ modpacks: { pack } });
        await expect(loadSeededConfig()).resolves.toBeNull();
    });

    test("returns null when a real loader fails", async () => {
        await seedConfigRoot({
            config: {
                cmdPrefix: 1
            }
        });
        globalThis.projRoot = tempRoot;
        globalThis.projRootUrl = pathToFileURL(tempRoot).href;

        vi.resetModules();
        const { loadConfig } = await import("../../src/config/loadConfig.js");

        await expect(loadConfig(console)).resolves.toBeNull();
    });
});
