import { describe, expect, test } from "vitest";

import Modpack from "../../../src/structures/modpack/Modpack.js";
import RecipeWorkerClient from "../../../src/sources/RecipeWorkerClient.js";
import Questbook from "../../../src/structures/questbook/Questbook.js";
import BetterQuestingSource from "../../../src/sources/questbook/BetterQuestingSource.js";

import PackModes from "../../../src/structures/PackModes.js";

const http = { request: async () => ({}) };

const recipes = {
    searchUrls: ["https://worker.example/search"],
    shotUrl: "https://worker.example/shot",
    siteUrl: "https://worker.example"
};

describe("Modpack", () => {
    test("labels the pack with its version when one is set", () => {
        expect(new Modpack("nfu", { title: "Nomifactory CEu", version: "1.7.7" }, http).label).toBe(
            "Nomifactory CEu 1.7.7"
        );
        expect(new Modpack("susy", { title: "Supersymmetry" }, http).label).toBe("Supersymmetry");
        expect(new Modpack("bare", {}, http).title).toBe("bare");
    });

    test("only creates the recipe source and questbook it is configured with", () => {
        const questbook = { normal: "x" };

        const full = new Modpack("nfu", { title: "Test Pack", recipes, questbook }, http),
            empty = new Modpack("nfu", { title: "Test Pack" }, http);

        expect(full.recipes).toBeInstanceOf(RecipeWorkerClient);
        expect(full.recipes.http).toBe(http);
        expect(full.questbook).toBeInstanceOf(Questbook);
        expect(full.questbook.title).toBe("Test Pack");
        expect(full.questbook.source).toBeInstanceOf(BetterQuestingSource);
        expect(full.questbook.source.urls).toEqual({ normal: "x" });

        expect(empty.recipes).toBeNull();
        expect(empty.questbook).toBeNull();
    });

    test("resolves the requested mode and ignores expert mode in packs without it", () => {
        const both = new Modpack("nfu", { title: "Test Pack", modes: ["normal", "expert"] }, http),
            normalOnly = new Modpack("susy", { title: "Supersymmetry" }, http);

        expect(both.getMode(false)).toBe(PackModes.normal);
        expect(both.getMode(true)).toBe(PackModes.expert);
        expect(normalOnly.modes).toEqual([PackModes.normal]);
        expect(normalOnly.hasMode(PackModes.expert)).toBe(false);

        expect(normalOnly.getMode(true)).toBe(PackModes.normal);
    });

    test("tells whether any modpack config sets up a part", () => {
        const configs = { nfu: { title: "Test Pack", recipes }, susy: { title: "Supersymmetry" } };

        expect(Modpack.isConfigured(configs, "recipes")).toBe(true);
        expect(Modpack.isConfigured(configs, "questbook")).toBe(false);
        expect(Modpack.isConfigured({}, "recipes")).toBe(false);
    });

    test("builds the worker's item page link", () => {
        const pack = new Modpack("nfu", { title: "Test Pack", recipes }, http);
        expect(pack.recipes.getItemUrl("gregtech:meta_ingot@324")).toBe(
            "https://worker.example/?item=gregtech%3Ameta_ingot%40324"
        );
    });
});
