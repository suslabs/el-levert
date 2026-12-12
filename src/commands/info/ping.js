import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import Benchmark from "../../util/misc/Benchmark.js";

class PingCommand {
    static info = {
        name: "ping",
        description: "Check whether the bot is responding.",
        aliases: ["p"],
        category: "info"
    };

    async handler(ctx) {
        Benchmark.startTiming("ping");

        const sentMessage = await ctx.reply(fmt`${configEmoji("info")} Pinging...`);

        const sentTimestamp = sentMessage.createdTimestamp,
            originalTimestamp = ctx.msg.createdTimestamp;

        const totalLatency = Util.timeDelta(sentTimestamp, originalTimestamp),
            serverLatency = Benchmark.stopTiming("ping", false);

        const totalWarn = totalLatency > Util.durationMillis.second ? fmt` ${configEmoji("warn")}` : "",
            serverWarn = serverLatency > 100 ? fmt` ${configEmoji("warn")}` : "";

        await ctx.edit(
            fmt`${configEmoji("ok")} Pong!
${bold("Total latency:")} ${code(totalLatency + "ms")}${totalWarn}
${bold("Server latency:")} ${code(serverLatency + "ms")}${serverWarn}`
        );
    }
}

export default PingCommand;
