import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

class StopCommand {
    static info = {
        name: "stop",
        description: "Stop the bot.",
        ownerOnly: true,
        category: "owner-only"
    };

    async handler(ctx) {
        await ctx.reply(fmt`${configEmoji("info")} Stopping bot...`);

        await getClient().stop(true);
    }
}

export default StopCommand;
