import BaseDiscordTransport from "./BaseDiscordTransport.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import LoggerError from "../../errors/LoggerError.js";

class ChannelTransport extends BaseDiscordTransport {
    static $name = "discord.channel";

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        super({
            sendInterval: 2 * Util.durationMillis.second,
            ...options
        });
    }

    init(options) {
        let channel = options.channel;

        if (channel == null) {
            channel = this._getChannel(options.channelId);
        } else {
            this.channelId = channel.id;
        }

        this.channel = channel;
        this.initialized = true;
    }

    async sendLog(log) {
        await this.channel.send(log);
    }

    getDisabledMessage() {
        return "Disabled channel transport.";
    }

    static _disableCodes = ["nonTextChannel"];

    _getChannel(id) {
        if (!this._hasClient || !Util.nonemptyString(id)) {
            throw new LoggerError(
                "If a channel object wasn't provided, a client object and a channel id must be provided instead"
            );
        }

        this.channelId = id;
        const channel = this.client.channels.cache.get(id);

        if (typeof channel === "undefined") {
            throw new LoggerError("Channel not found", id);
        }

        return channel;
    }
}

export default ChannelTransport;
