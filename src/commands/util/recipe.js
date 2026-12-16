import Modpack from "../../structures/modpack/Modpack.js";
import ListDetail from "../../structures/views/ListDetail.js";
import Paginator from "../../structures/components/Paginator.js";
import RecipeView from "../../structures/views/RecipeView.js";

import KnowledgeSourceTypes from "../../sources/KnowledgeSourceTypes.js";

import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

import ModpackError from "../../errors/ModpackError.js";

const numberedItem = /\b(?:tier|mk|mark|level|stage|grade|class|rank|miners?)$/i;

function parseQuery(parts) {
    const words = [...parts],
        last = words.at(-1);

    let number = null;

    if (Util.multiple(words) && typeof last === "string" && /^\d+$/.test(last) && !numberedItem.test(words.at(-2))) {
        number = Number(words.pop());
    }

    return { query: words.join(" ").trim(), number };
}

class RecipeCommand {
    static searchTimeout = 8 * Util.durationMillis.second;

    static info = {
        name: "rp",
        category: "util",
        args: "<item> [machine] [--uses] [--expert] [--light] [--list] [--page <num>] [--limit <num>] [--all]",
        description: "Looks up recipes and item uses for this server's modpack.",
        usage: `- Add a machine name to filter results.
- --uses: Find recipes that consume the item.
- --expert: Look up expert mode recipes (packs with an expert mode).
- --light: Use the light theme for cards.
- --list: Always show the result list.
- --page <num>: Page number of results (default: 1).
- --limit <num>: Results per page (1-${ListDetail.maxLimit}, default: ${Paginator.defaultLimit}).
- --all: Dump all matching results.`,
        arguments: [
            ...Paginator.getArguments(),
            {
                name: "uses",
                kind: "flag",
                aliases: ["use"]
            },
            {
                name: "expert",
                kind: "flag"
            },
            {
                name: "light",
                kind: "flag"
            },
            {
                name: "list",
                kind: "flag"
            },
            {
                name: "parts",
                kind: "list"
            }
        ]
    };

    load() {
        return Modpack.isConfigured(getClient().modpacks, KnowledgeSourceTypes.recipes);
    }

    async handler(ctx) {
        const pack = getClient().modpackManager.getForGuild(ctx.guildId),
            recipes = pack?.sources.get(KnowledgeSourceTypes.recipes) ?? null;

        if (recipes === null) {
            return RecipeView.notice(fmt`${configEmoji("info")} Recipes aren't set up for this server.`);
        }

        const args = {
            ...parseQuery(ctx.arg("parts")),
            uses: ctx.arg("uses") ?? false,
            expert: ctx.arg("expert") ?? false,
            light: ctx.arg("light") ?? false,
            list: ctx.arg("list") ?? false
        };

        if (Util.empty(args.query)) {
            return RecipeView.help(`${this.prefix}${this.name}`, pack);
        }

        try {
            const mode = pack.getMode(args.expert);

            const data = await recipes.search(args.query, mode, {
                uses: args.uses,
                timeout: RecipeCommand.searchTimeout
            });

            return await new RecipeView(pack, recipes, data, { ...args, mode }).reply(ctx);
        } catch (err) {
            if (!(err instanceof ModpackError)) {
                throw err;
            }

            return RecipeView.notice(fmt`${configEmoji("warn")} ${err.message}.`);
        }
    }
}

export default RecipeCommand;
