import createEnum from "../../util/createEnum.js";

const VMRequestHeaders = createEnum({
    auth: "X-Levert-Request-Auth",
    botName: "X-Levert-Bot-Name",
    timestamp: "X-Leveret-Timestamp",
    requestId: "X-Leveret-Request-Id",
    discordUser: "X-Leveret-Discord-User",
    source: "X-Leveret-Source",
    tag: "X-Leveret-Tag",
    tagOwner: "X-Leveret-Tag-Owner"
});

export default VMRequestHeaders;
