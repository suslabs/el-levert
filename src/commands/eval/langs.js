import { fmt, bold, list, configEmoji } from "../../structures/text/format.js";

function formatNames(langNames) {
    const lines = Object.entries(langNames).map(([key, name]) => fmt`${key} - ${bold(name)}`);
    return list(lines, { ordered: true });
}

class EvalLangsCommand {
    static info = {
        name: "langs",
        parent: "eval",
        subcommand: true,
        description: "List all supported programming languages and runtime environments available for evaluation."
    };

    handler() {
        const description = formatNames(this.parentCmd.langNames);

        const embed = { description };

        return {
            content: fmt`${configEmoji("info")} Supported languages:`,
            embeds: [embed]
        };
    }
}

export default EvalLangsCommand;
