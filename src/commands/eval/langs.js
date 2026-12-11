import { EmbedBuilder } from "discord.js";

import { getEmoji } from "../../LevertClient.js";

import { fmt, bold, list } from "../../structures/text/format.js";

function formatNames(langNames) {
    const lines = Object.entries(langNames).map(([key, name]) => fmt`${key} - ${bold(name)}`);
    return list(lines, { ordered: true }).render(true);
}

class EvalLangsCommand {
    static info = {
        name: "langs",
        parent: "eval",
        subcommand: true,
        description: "List all supported programming languages and runtime environments available for evaluation."
    };

    handler() {
        const format = formatNames(this.parentCmd.langNames);

        const embed = new EmbedBuilder().setDescription(format);

        return {
            content: `${getEmoji("info")} Supported languages:`,
            embeds: [embed]
        };
    }
}

export default EvalLangsCommand;
