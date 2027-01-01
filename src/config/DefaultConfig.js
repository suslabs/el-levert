import Util from "../util/Util.js";
import DiscordUtil from "../util/DiscordUtil.js";

const DefaultConfig = Object.freeze({
    limits: {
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
        }
    },

    commands: {
        rateLimit: {
            limit: true,
            round: true
        },
        rateLimitWindow: {
            limit: true,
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
        waitTime: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        },
        interactionTimeout: {
            min: 0,
            round: true,
            mult: Util.durationMillis.second
        }
    },

    server: {
        rateLimit: {
            limit: true,
            round: true
        },
        rateLimitWindow: {
            base: 1,
            min: Util.durationMillis.second,
            round: true,
            mult: Util.durationMillis.second
        }
    },

    reminders: {
        restoreLimit: {
            min: 0
        },
        sendInterval: {
            limit: true,
            round: true,
            mult: Util.durationMillis.second
        }
    },

    vm: {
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
        inspector: {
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
        http: {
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
        }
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
    }
});

export default DefaultConfig;
