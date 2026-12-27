import Util from "../util/Util.js";
import DiscordUtil from "../util/DiscordUtil.js";

const DefaultConfig = Object.freeze({
    outCharLimit: {
        min: 0,
        max: DiscordUtil.msgCharLimit
    },
    outLineLimit: {
        min: 0,
        max: DiscordUtil.msgCharLimit
    },

    embedCharLimit: {
        min: 0,
        max: DiscordUtil.embedCharLimit
    },
    embedLineLimit: {
        min: 0,
        max: DiscordUtil.embedCharLimit
    },
    errorCharLimit: {
        min: 0,
        max: DiscordUtil.embedCharLimit
    },
    maxFileSize: {
        limit: true,
        round: true,
        mult: Util.dataBytes.megabyte
    },

    commandRateLimit: {
        limit: true,
        round: true
    },
    commandRateLimitWindow: {
        limit: true,
        round: true,
        mult: Util.durationMillis.second
    },
    apiRateLimit: {
        limit: true,
        round: true
    },
    apiRateLimitWindow: {
        base: 1,
        min: Util.durationMillis.second,
        round: true,
        mult: Util.durationMillis.second
    },

    minResponseTime: {
        limit: true,
        max: 10 * Util.durationMillis.second,
        round: true,
        mult: Util.durationMillis.second
    },
    globalTimeLimit: {
        limit: true,
        round: true,
        mult: Util.durationMillis.second
    },
    commandWaitTime: {
        limit: true,
        round: true,
        mult: Util.durationMillis.second
    },
    interactionTimeout: {
        min: 0,
        round: true,
        mult: Util.durationMillis.second
    },

    vmInspector: {
        connectTimeout: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        },
        userConnectTimeout: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        },
        userActionTimeout: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        }
    },

    vmHttp: {
        maxUploadSize: {
            limit: true,
            round: true,
            mult: Util.dataBytes.megabyte
        },
        maxDownloadSize: {
            limit: true,
            round: true,
            mult: Util.dataBytes.megabyte
        },
        maxRequests: {
            limit: true,
            round: true
        },
        rateLimitWindow: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        }
    },

    timeLimit: {
        limit: true,
        round: true,
        mult: Util.durationMillis.second
    },
    otherTimeLimit: {
        limit: true,
        round: true,
        mult: Util.durationMillis.second
    },

    ai: {
        timeLimit: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        },
        requestTimeout: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        },
        modelCooldown: {
            limit: true,
            allowZero: true,
            round: true,
            mult: Util.durationMillis.second
        },
        maxModelCooldown: {
            limit: true,
            allowZero: true,
            round: true,
            mult: Util.durationMillis.second
        },
        maxDownloadSize: {
            limit: true,
            round: true,
            mult: Util.dataBytes.megabyte
        },
        rateLimitWindow: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        }
    },

    reminderRestoreLimit: {
        min: 0
    },
    reminderSendInterval: {
        limit: true,
        round: true,
        mult: Util.durationMillis.second
    }
});

export default DefaultConfig;
