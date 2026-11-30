import Modpack from "../../structures/modpack/Modpack.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import PaginationUtil from "../../util/commands/PaginationUtil.js";
import QuestSearchUtil from "../../util/commands/QuestSearchUtil.js";
import QuestbookUtil from "../../util/commands/QuestbookUtil.js";

import ModpackError from "../../errors/ModpackError.js";

class QuestbookCommand {
    static info = {
        name: "questbook",
        aliases: ["qb"],
        category: "util",
        args: "<quest or id> [--expert] [--page <num>] [--limit <num>] [--all]",
        description:
            "Shows a quest from this server's modpack questbook by name or id. When several quests match, lists them with buttons to open each one.",
        usage: "- <quest or id>: A quest name (fuzzy matched) or a quest id from the list.\n- --expert, -e: Search the expert mode questbook.",
        arguments: [
            ...PaginationUtil.getPaginationArguments(),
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
        return Modpack.isConfigured(getClient().modpacks, "questbook");
    }

    async handler(ctx) {
        const pack = getClient().modpackManager.getForGuild(ctx.guildId);

        if (pack?.questbook == null) {
            return `${getEmoji("info")} A questbook isn't set up for this server.`;
        }

        const book = pack.questbook;

        const query = (ctx.arg("query") ?? "").trim();

        if (Util.empty(query)) {
            return `${getEmoji("info")} ${this.getArgsHelp()}\nQuestbook: ${book.title}`;
        }

        try {
            const mode = pack.getMode(ctx.arg("expert") ?? false);

            const quest = QuestbookUtil.findQuest(book, mode, query);

            if (quest !== null) {
                return QuestbookUtil.formatQuest(book, mode, quest);
            }

            return await QuestSearchUtil.reply(ctx, book, mode, query);
        } catch (err) {
            if (!(err instanceof ModpackError)) {
                throw err;
            }

            return `${getEmoji("warn")} ${err.message}.`;
        }
    }
}

export default QuestbookCommand;
