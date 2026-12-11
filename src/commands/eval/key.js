import { getClient, getEmoji } from "../../LevertClient.js";

import { codeBlock } from "../../structures/text/format.js";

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
            ? `${getEmoji("info")} VM HTTP request signing is disabled.`
            : codeBlock(key.trim(), "pem").render(true);
    }
}

export default EvalKeyCommand;
