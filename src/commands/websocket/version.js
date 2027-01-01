import { getClient } from "../../LevertClient.js";

class VersionCommand {
    static info = {
        name: "version",
        arguments: [],
        response: [
            {
                name: "version",
                type: "string"
            }
        ]
    };

    handler() {
        const { version, commit } = getClient();

        const out = commit === null ? version : `${version} (${commit})`;
        return {
            version: out
        };
    }
}

export default VersionCommand;
