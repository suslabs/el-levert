import { loadBotConfig } from "../../config/loadConfig.js";

import { getClient, getLogger } from "../../LevertClient.js";

import { fmt, bold, configEmoji, number } from "../../structures/text/format.js";

import DiscordUtil from "../../util/DiscordUtil.js";

class RestartCommand {
    static info = {
        name: "restart",
        description: "Restart the bot.",
        aliases: ["reload"],
        ownerOnly: true,
        category: "owner-only"
    };

    async handler(ctx) {
        const time = await getClient().restart(() => {
            getLogger().info("Reloading configs...");
            return loadBotConfig(getLogger());
        });

        DiscordUtil.rebindMessage(ctx.msg, getClient().client);
        const elapsed = fmt`${number(time)} ms`;
        return fmt(true)`${configEmoji("ok")} Restarted bot in ${bold(elapsed)}.`;
    }
}

export default RestartCommand;
