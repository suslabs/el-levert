import { getClient } from "../../LevertClient.js";

import IntervalUtil from "../../util/date/IntervalUtil.js";

class UptimeCommand {
    static info = {
        name: "uptime"
    };

    handler() {
        return IntervalUtil.formatUptime(getClient().uptime, getClient().startedAt);
    }
}

export default UptimeCommand;
