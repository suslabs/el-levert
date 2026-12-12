import { getClient } from "../../LevertClient.js";

import { fmt, code, configEmoji } from "../../structures/text/format.js";

class HelpCommand {
    static info = {
        name: "help",
        description: "Show the available commands.",
        category: "info"
    };

    handler(ctx) {
        const help = getClient().commandManager.getHelp(ctx.perm);

        return fmt`${configEmoji("info")} Available commands are:
${help}

Use ${code(this.prefix + "(command) -help")} for per-command help when available.`;
    }
}

export default HelpCommand;
