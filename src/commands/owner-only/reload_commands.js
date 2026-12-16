import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class ReloadCommandsCommand {
    static info = {
        name: "reload_commands",
        description: "Reload the bot commands.",
        ownerOnly: true,
        category: "owner-only"
    };

    async handler() {
        getClient().silenceDiscordTransports(true);

        const res = await getClient().commandManager.reloadCommands();

        getClient().silenceDiscordTransports(false);

        if (res === null) {
            return fmt`${configEmoji("error")} Reloading commands failed.`;
        } else if (res.total < 1) {
            return fmt`${configEmoji("info")} No commands were reloaded.`;
        } else {
            const { ok, bad, total } = res;
            return fmt`${configEmoji("ok")} Reloaded ${bold(total)} command${Util.s(total)}. ${bold(ok)} successful, ${bold(bad)} failed.`;
        }
    }
}

export default ReloadCommandsCommand;
