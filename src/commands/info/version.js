import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

class VersionCommand {
    static info = {
        name: "version",
        description: "Show the current bot version.",
        category: "info"
    };

    handler() {
        return fmt(true)`${configEmoji("info")} Current bot version: ${bold(getClient().version)}`;
    }
}

export default VersionCommand;
