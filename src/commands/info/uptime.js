import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import IntervalUtil from "../../util/date/IntervalUtil.js";

class UptimeCommand {
    static info = {
        name: "uptime",
        description: "Show how long the bot has been running.",
        category: "info"
    };

    handler() {
        const uptime = IntervalUtil.formatUptime(getClient().uptime, getClient().startedAt);
        return fmt(true)`${configEmoji("info")} ${uptime}`;
    }
}

export default UptimeCommand;
