import { getClient } from "../../LevertClient.js";

import { fmt, codeBlock, configEmoji } from "../../structures/text/format.js";

class EvalKeyCommand {
    static info = {
        name: "key",
        parent: "eval",
        subcommand: true,
        description: "Print the public key for verifying script HTTP requests."
    };

    handler() {
        const key = getClient().tagVM.httpPublicKey;

        return key === null
            ? fmt`${configEmoji("info")} VM HTTP request signing is disabled.`
            : codeBlock(key.trim(), "pem");
    }
}

export default EvalKeyCommand;
