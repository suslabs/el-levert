import RecipeTool from "./RecipeTool.js";
import RecipeWorkerClient from "../../../../sources/RecipeWorkerClient.js";

import AICallLedger from "../../../../structures/ai/AICallLedger.js";

import { OverclockingValues } from "../../../../structures/OverclockingValues.js";
import PackModes from "../../../../structures/PackModes.js";
import AIPhases from "../../../../structures/ai/AIPhases.js";

import { getClient } from "../../../../LevertClient.js";

import { fmt, bold, join } from "../../../../structures/text/format.js";

import Util from "../../../../util/Util.js";
import ArrayUtil from "../../../../util/ArrayUtil.js";
import AIUtil from "../../../../util/ai/AIUtil.js";
import HTMLUtil from "../../../../util/misc/HTMLUtil.js";
import ToolParams from "../../../../util/ai/ToolParams.js";

const wordRegex = /[^a-z0-9]+/;

function getInitials(name) {
    return name
        .toLowerCase()
        .split(wordRegex)
        .filter(Util.nonemptyString)
        .map(word => Util.first(word))
        .join("");
}

function toSeconds(ticks) {
    return ticks / OverclockingValues.ticksPerSecond;
}

class SearchRecipesTool extends RecipeTool {
    static info = {
        name: "search_recipes",
        emoji: "🧪",
        phase: AIPhases.searching,
        description:
            "Look up an item's recipes (or, with uses, what it's used in) in the modpack's recipe viewer. Search for the item alone and put a machine type in machine. Recipes come ranked, main production route first, each with a role: hot (EBF step making the hot ingot), cool (Vacuum Freezer cooling it), make, byproduct, recycle or reshape.",
        parameters: ToolParams.object(
            {
                query: ToolParams.string(
                    'The item or material name only, e.g. "Liquid Ender Air". Never add machines or extra words.'
                ),
                machine: ToolParams.string(
                    'Only show recipes made in this machine type, e.g. "Distillation Tower", "EBF", "LCR".'
                ),
                uses: ToolParams.boolean("List recipes that use the item instead of ones that make it."),
                expert: ToolParams.boolean(
                    "Use expert (hard) mode recipes. Items only in expert mode switch to it on their own."
                )
            },
            ["query"]
        )
    };

    static maxCalls = 4;

    static resultFields = ["recipes", "uses"];
    static sourceField = null;

    static maxResults = 15;
    static maxTriageQueries = 4;
    static maxTriageQueryLength = 100;

    static preLookupNote =
        "Pack recipe lookups (evidence only). Verify the requested form and every recipe step. Ask the user to pick from any choices or give an exact name or ID for unmatched items.";
    static preLookupUnavailable = "I couldn't check the pack's recipe data right now.";
    static preLookupMissing =
        "I couldn't verify a matching recipe in the pack's recipe data. What are the exact item names or IDs shown in JEI?";
    static machineMissNote = "No recipes in that machine. Pick one from machines instead of searching again.";

    static triageSpec = Object.freeze({
        field: "recipeQueries",
        requiresResearch: true,
        schema: {
            type: "array",
            description:
                "Literal item names or IDs for pack recipe and production questions. Empty for other requests.",
            items: ToolParams.object(
                {
                    query: ToolParams.string("Exact item text."),
                    machine: ToolParams.string("Machine name only when specified by the user."),
                    uses: ToolParams.boolean("Item is an input."),
                    expert: ToolParams.boolean("True for explicit expert mode, false for explicit normal mode.")
                },
                ["query", "uses"]
            )
        },
        normalize: (value, guard) => SearchRecipesTool._normalizeTriageQueries(value, guard)
    });

    static machineAliases = Object.freeze({
        ebf: "blast furnace",
        pbf: "primitive blast furnace",
        abs: "alloy blast smelter",
        lcr: "chemical reactor",
        vf: "vacuum freezer",
        dt: "distillation tower"
    });

    getStatus(args) {
        return `Searching recipes for "${this.formatArg(args.query)}"`;
    }

    async preLookup(queries, session) {
        if (!session.toolPolicy.allows(this.name) || !this.isAvailable(session)) {
            return {
                reply: session.toolPolicy.isExplicit ? null : SearchRecipesTool.preLookupUnavailable
            };
        }

        const rawResults = await session.runToolCalls(queries.map(args => ({ name: this.name, args }))),
            results = rawResults.map(AICallLedger.unwrap),
            missing = queries.filter((_, i) => !this.hasFindings(results[i])).map(({ query }) => query);

        if (
            missing.length === queries.length &&
            !results.some(result => result.item) &&
            Util.empty(session.getPendingTools())
        ) {
            const choices = Util.single(results) ? Util.first(results).choices : undefined;

            if (Array.isArray(choices) && !Util.empty(choices)) {
                const formatted = join(choices.map(bold), ", ");
                return { reply: fmt(true)`Which form do you want to look up? ${formatted}.` };
            } else if (results.every(result => typeof result.error === "string")) {
                return { reply: SearchRecipesTool.preLookupUnavailable };
            }

            return { reply: SearchRecipesTool.preLookupMissing };
        }

        return {
            note: getClient().aiManager.prompt.buildPreLookupNote(SearchRecipesTool.preLookupNote, {
                results,
                missing
            })
        };
    }

    async execute(args, session) {
        const query = this.requireString(args, "query");

        const pack = session.modpack;

        let expert = session.resolveExpert(args.expert);

        const uses = args.uses ?? false,
            machine = Util.nonemptyString(args.machine) ? args.machine.trim() : null;

        let { data, item, fluid } = await this._resolveItem(query, uses, session, expert);

        if (item === null && typeof args.expert === "undefined" && !expert && pack.hasMode(PackModes.expert)) {
            const match = await this._resolveItem(query, uses, session, true);

            if (match.item !== null) {
                ({ data, item, fluid } = match);
                expert = true;
                session.resolveExpert(true);
            }
        }

        const alternatives = (data.alternatives ?? []).map(alt => HTMLUtil.stripTags(alt.name));

        if (item === null) {
            const suggestions = [data.item?.name, ...alternatives];
            return { query, found: false, suggestions: suggestions.filter(Util.nonemptyString) };
        }

        if (!fluid && machine === null) {
            const choices = SearchRecipesTool._getMaterialForms(query, item, alternatives);

            if (!Util.empty(choices)) {
                return {
                    query,
                    found: false,
                    choices,
                    note: "The material has several forms. Ask which form the user wants."
                };
            }
        }

        const out = {
            mode: pack.getMode(expert),
            item,
            machine,
            alternatives
        };

        const entries = (uses ? data.uses : data.recipes) ?? [],
            getType = uses ? use => use.t : recipe => recipe.type;

        const matches = SearchRecipesTool._filterByMachine(entries, getType, machine),
            shown = matches.slice(0, SearchRecipesTool.maxResults);

        out.machines = SearchRecipesTool._countMachines(entries, getType);

        if (uses) {
            out.uses = shown.map(use => SearchRecipesTool._formatUse(use));
            out.totalUses = matches.length;
        } else {
            out.recipes = shown.map(recipe => SearchRecipesTool._formatRecipe(recipe, item.id));
            out.totalRecipes = matches.length;
        }

        if (machine !== null && Util.empty(matches)) {
            out.note = SearchRecipesTool.machineMissNote;
        }

        return out;
    }

    static _fluidQualifier = /^(?:fluid|molten)\s+|\s+(?:fluid|\(fluid\))$/gi;
    static _materialForms = new Set(["dust", "ingot", "gem"]);

    static _normalizeTriageQueries(value, guard) {
        const queries = new Map();

        for (const entry of ArrayUtil.guaranteeArray(value, null, true)) {
            if (
                !Util.nonemptyString(entry?.query) ||
                entry.query.length > SearchRecipesTool.maxTriageQueryLength ||
                guard.contains(entry.query)
            ) {
                continue;
            }

            const query = entry.query.trim(),
                machine = Util.nonemptyString(entry.machine) ? entry.machine.trim() : undefined;

            const uses = entry.uses === true,
                expert = typeof entry.expert === "boolean" ? entry.expert : undefined;

            const key = `${expert}:${uses}:${machine?.toLowerCase()}:${AIUtil.normalizeQuery(query)}`;
            queries.set(key, { query, uses, expert, ...(machine ? { machine } : {}) });

            if (queries.size >= SearchRecipesTool.maxTriageQueries) {
                break;
            }
        }

        return Array.from(queries.values());
    }

    static _getMaterialForms(query, item, alternatives) {
        query = AIUtil.normalizeQuery(query);

        if (!item.id?.startsWith("f:") || AIUtil.normalizeQuery(item.name) !== query) {
            return [];
        }

        const prefix = `${query} `;

        const forms = alternatives.filter(name => {
            const normalized = AIUtil.normalizeQuery(name);
            return (
                normalized.startsWith(prefix) && SearchRecipesTool._materialForms.has(normalized.slice(prefix.length))
            );
        });

        return Util.empty(forms) ? [] : ArrayUtil.unique([...forms, `${item.name} (fluid)`]);
    }

    static _matchesMachine(type, machine) {
        const lowerType = HTMLUtil.stripTags(type).toLowerCase();

        machine = machine.toLowerCase();
        machine = SearchRecipesTool.machineAliases[machine] ?? machine;

        return lowerType.includes(machine) || getInitials(lowerType) === machine;
    }

    static _filterByMachine(entries, getType, machine) {
        if (machine === null) {
            return entries;
        }

        return entries.filter(entry => SearchRecipesTool._matchesMachine(getType(entry), machine));
    }

    static _countMachines(entries, getType) {
        return Object.fromEntries(ArrayUtil.frequency(entries, entry => HTMLUtil.stripTags(getType(entry))));
    }

    static _getItem(data, query) {
        if (data.error === RecipeWorkerClient.notFoundError || data.item == null) {
            return null;
        }

        const { id, name } = data.item,
            item = { id, name: HTMLUtil.stripTags(name) };

        query = AIUtil.normalizeQuery(query);
        const matches = ` ${AIUtil.normalizeQuery(item.name)} `.includes(` ${query} `) || id?.toLowerCase() === query;

        return matches ? item : null;
    }

    static _formatRecipe(recipe, itemId) {
        const out = {
            itemId: recipe.itemId ?? itemId,
            idx: recipe.idx ?? null,
            role: recipe.role,
            machine: recipe.type,
            euPerTick: recipe.eu,
            seconds: toSeconds(recipe.dur),
            tier: recipe.tier,
            heat: recipe.heat,
            cleanroom: recipe.clean ?? false,
            inputs: HTMLUtil.stripTags(recipe.ins),
            outputs: HTMLUtil.stripTags(recipe.outs)
        };

        const variants = recipe.variants ?? [];

        if (!Util.empty(variants)) {
            out.variants = variants.length;
            out.alsoIn = ArrayUtil.unique(variants.map(variant => variant.type).filter(type => type !== recipe.type));
        }

        return out;
    }

    static _formatUse(use) {
        return {
            makes: HTMLUtil.stripTags(use.n),
            machine: use.t,
            euPerTick: use.e,
            seconds: toSeconds(use.d),
            inputs: HTMLUtil.stripTags(use.i)
        };
    }

    async _search(query, uses, session, expert) {
        const recipes = this.getSource(session),
            mode = session.modpack.getMode(expert);

        return await recipes.search(query, mode, {
            uses,
            timeout: session.toolTimeout()
        });
    }

    async _resolveItem(query, uses, session, expert) {
        const data = await this._search(query, uses, session, expert),
            item = SearchRecipesTool._getItem(data, query);

        const fluidQuery = query.replace(SearchRecipesTool._fluidQualifier, "").trim(),
            fluid = fluidQuery !== query;

        if (item === null && fluid && Util.nonemptyString(fluidQuery)) {
            const fluidData = await this._search(fluidQuery, uses, session, expert),
                fluidItem = SearchRecipesTool._getItem(fluidData, fluidQuery);

            if (fluidItem?.id?.startsWith("f:")) {
                return { data: fluidData, item: fluidItem, fluid };
            }
        }

        return { data, item, fluid };
    }
}

export default SearchRecipesTool;
