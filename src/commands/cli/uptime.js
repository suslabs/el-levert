import { getClient } from "../../LevertClient.js";

import IntervalUtil from "../../util/date/IntervalUtil.js";

class UptimeCommand {
    static info = {
        name: "uptime"
    };

    handler() {
        return IntervalUtil.formatUptime(getClient().uptime, getClient().startedAt).render(false);
    }
}

export default UptimeCommand;
