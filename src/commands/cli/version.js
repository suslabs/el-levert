import { getClient } from "../../LevertClient.js";

class VersionCommand {
    static info = {
        name: "version"
    };

    handler() {
        const { version, commit } = getClient();

        const out = commit === null ? version : `${version} (${commit})`;
        return `Current bot version: ${out}`;
    }
}

export default VersionCommand;
