import { getClient } from "../../LevertClient.js";

import { fmt } from "../../structures/text/format.js";

class HelpCommand {
    static info = {
        name: "help",
        aliases: ["list"]
    };

    handler() {
        const help = getClient().cliCommandManager.getHelp();
        return fmt`Available commands are:\n${help}`;
    }
}

export default HelpCommand;
