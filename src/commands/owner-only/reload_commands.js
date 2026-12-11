import { getClient, getEmoji } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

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
            return `${getEmoji("error")} Reloading commands failed.`;
        } else if (res.total < 1) {
            return `${getEmoji("info")} No commands were reloaded.`;
        } else {
            const { ok, bad, total } = res,
                s = total === 1 ? "" : "s";

            return fmt(
                true
            )`${configEmoji("ok")} Reloaded ${bold(total)} command${s}. ${bold(ok)} successful, ${bold(bad)} failed.`;
        }
    }
}

export default ReloadCommandsCommand;
