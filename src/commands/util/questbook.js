import { inlineCode } from "discord.js";

import QuestbookView from "../../structures/views/QuestbookView.js";
import Paginator from "../../structures/components/Paginator.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";

function formatNames(manager) {
    return manager.names.map(name => `${inlineCode(name)} (${manager.get(name).title})`).join(", ");
}

class QuestbookCommand {
    static maxResults = 50;

    static info = {
        name: "questbook",
        aliases: ["qb"],
        category: "util",
        args: "<questbook> <quest or id> [--expert] [--page <num>] [--limit <num>] [--all]",
        description:
            "Shows a quest from a modpack questbook by name or id. When several quests match, lists them with buttons to open each one.",
        usage: "- <questbook>: Which questbook to search (e.g. nfu).\n- <quest or id>: A quest name (fuzzy matched) or a quest id from the list.\n- --expert, -e: Search the expert mode questbook.",
        arguments: [
            ...Paginator.getArguments(),
            {
                name: "expert",
                kind: "option",
                type: "boolean",
                shorthand: "e"
            },
            {
                name: "book",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "query",
                kind: "rest"
            }
        ]
    };

    load() {
        if (Util.empty(Object.keys(getClient().questbooks))) {
            return false;
        }
    }

    async handler(ctx) {
        const manager = getClient().questbookManager;

        const name = ctx.arg("book"),
            query = (ctx.arg("query") ?? "").trim();

        if (Util.empty(name) || Util.empty(query)) {
            return `${getEmoji("info")} ${this.getArgsHelp()}\nQuestbooks: ${formatNames(manager)}`;
        }

        try {
            const book = manager.get(name),
                mode = book.getMode(ctx.arg("expert") ?? false);

            const quest = book.get(query, mode) ?? book.findByTitle(query, mode);

            const view = new QuestbookView(book, mode);

            if (quest !== null) {
                return view.renderDetail(quest);
            }

            const results = book.searchTitles(query, mode, QuestbookCommand.maxResults);

            return await view.reply(ctx, results, query, `${this.prefix}${Util.first(this.aliases)}`);
        } catch (err) {
            if (err.name !== "QuestbookError") {
                throw err;
            }

            return `${getEmoji("warn")} ${err.message}. Questbooks: ${formatNames(manager)}`;
        }
    }
}

export default QuestbookCommand;
