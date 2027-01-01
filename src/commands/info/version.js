import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

class VersionCommand {
    static info = {
        name: "version",
        description: "Show the current bot version.",
        category: "info"
    };

    handler() {
        const { version, commit } = getClient();

        const out = commit === null ? bold(version) : fmt`${bold(version)} (${code(commit)})`;
        return fmt`${configEmoji("info")} Current bot version: ${out}`;
    }
}

export default VersionCommand;
