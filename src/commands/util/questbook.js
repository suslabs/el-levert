import Modpack from "../../structures/modpack/Modpack.js";
import QuestbookView from "../../structures/views/QuestbookView.js";
import Paginator from "../../structures/components/Paginator.js";

import KnowledgeSourceTypes from "../../sources/KnowledgeSourceTypes.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

import ModpackError from "../../errors/ModpackError.js";

class QuestbookCommand {
    static maxResults = 50;

    static info = {
        name: "questbook",
        aliases: ["qb"],
        category: "util",
        args: "<quest or id> [--expert] [--page <num>] [--limit <num>] [--all]",
        description:
            "Shows a quest from this server's modpack questbook by name or id. When several quests match, lists them with buttons to open each one.",
        usage: "- <quest or id>: A quest name (fuzzy matched) or a quest id from the list.\n- --expert, -e: Search the expert mode questbook.",
        arguments: [
            ...Paginator.getArguments(),
            {
                name: "expert",
                kind: "option",
                type: "boolean",
                shorthand: "e"
            },
            {
                name: "query",
                kind: "rest"
            }
        ]
    };

    load() {
        return Modpack.isConfigured(getClient().modpacks, KnowledgeSourceTypes.questbook);
    }

    async handler(ctx) {
        const pack = getClient().modpackManager.getForGuild(ctx.guildId),
            book = pack?.sources.get(KnowledgeSourceTypes.questbook) ?? null;

        if (book === null) {
            return `${getEmoji("info")} A questbook isn't set up for this server.`;
        }

        const query = (ctx.arg("query") ?? "").trim();

        if (Util.empty(query)) {
            return fmt(true)`${configEmoji("info")} ${this.formatArgsHelp()}\nQuestbook: ${book.title}`;
        }

        try {
            const mode = pack.getMode(ctx.arg("expert") ?? false);

            const quest = book.get(query, mode) ?? book.findByTitle(query, mode);

            const view = new QuestbookView(book, mode);

            if (quest !== null) {
                return view.renderDetail(quest);
            }

            const results = book.searchTitles(query, mode, QuestbookCommand.maxResults);

            return await view.reply(ctx, results, query, `${this.prefix}${Util.first(this.aliases)}`);
        } catch (err) {
            if (!(err instanceof ModpackError)) {
                throw err;
            }

            return `${getEmoji("warn")} ${err.message}.`;
        }
    }
}

export default QuestbookCommand;
