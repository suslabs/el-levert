import AIReply from "../../structures/ai/AIReply.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class AskCommand {
    static info = {
        name: "ask",
        aliases: ["a", "ai"],
        category: "ai",
        subcommands: ["status"],
        continueOnReply: true,
        disableTimeout: true,
        args: "<question>",
        description:
            "Ask the AI assistant. It can search the questbook, recipes, tags, chat history, server members and the web, run calculations and look at images. You can ask it to use or avoid a specific source. Reply to a message or attach an image to ask about it.",
        usage: "- <question>: What you want to know. Follow-up suggestions appear as buttons under the answer.",
        arguments: [
            {
                name: "question",
                kind: "rest"
            }
        ]
    };

    load() {
        if (!getConfig().features.ai) {
            return false;
        }
    }

    async handler(ctx) {
        if (getClient().checkComponent("managers", "aiManager", { throwErrors: false, altName: "AI" })) {
            return fmt`${configEmoji("error")} AI is currently unavailable.`;
        }

        const question = (ctx.arg("question") ?? "").trim();

        if (Util.empty(question)) {
            return fmt`${configEmoji("info")} ${this.formatArgsHelp("question")}`;
        }

        await new AIReply(ctx).answer(question);
    }
}

export default AskCommand;
