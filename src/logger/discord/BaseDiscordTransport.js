import Transport from "winston-transport";
import { EmbedBuilder, TimestampStyles, DiscordAPIError } from "discord.js";

import { EmbedColors, defaultColor } from "./EmbedColors.js";

import { fmt, bold, codeBlock, timestamp } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import IntervalLoop from "../../util/misc/IntervalLoop.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";

import LoggerError from "../../errors/LoggerError.js";

function getEmbedColor(level) {
    return EmbedColors[level] ?? defaultColor;
}

class BaseDiscordTransport extends Transport {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        super(options);

        const compName = ObjectUtil.resolveName(this.constructor);

        if (!Util.nonemptyString(compName)) {
            throw new LoggerError("Discord transport must have a default name");
        }

        FunctionUtil.requireFunction(this.sendLog, LoggerError, "Child class must have a sendLog function");

        const name = options.name ?? compName,
            client = options.client ?? null;

        const charLimit = options.charLimit ?? DiscordUtil.embedCharLimit,
            sendInterval = options.sendInterval ?? 0;

        this.name = name;
        this.client = client;
        this._hasClient = client !== null;

        this.charLimit = Util.clamp(charLimit, 0, DiscordUtil.embedCharLimit);
        this.sendInterval = sendInterval;

        this.initialized = false;

        if (typeof this.init === "function") {
            this.init(options);
        } else {
            this.initialized = true;
        }

        this._buffer = [];
        this._sendLoop = new IntervalLoop(this._sendLogs, this.sendInterval, err => this._handleDiscordError(err));

        if (this.sendDelayed) {
            this._sendLoop.start();
        }
    }

    get sendDelayed() {
        return this.sendInterval > 0;
    }

    log(info, callback) {
        setImmediate(() => this.emit("logged", info));

        if (!this.initialized || info.discord === false) {
            callback();
            return;
        }

        if (this.sendDelayed) {
            this._buffer.push(info);
        } else {
            this._logToDiscord(info).catch(err => this._handleDiscordError(err));
        }

        callback();
    }

    close() {
        this.initialized = false;
        this._buffer.length = 0;

        return Util.maybeAsyncThen(
            () => this._sendLoop.stop(),
            () => FunctionUtil.apply(this.onClose, this)
        );
    }

    static _disableCodes = [];

    _formatLog(info) {
        let header = bold(Util.capitalize(info.level)),
            fileContent = "";

        const embed = new EmbedBuilder().setColor(getEmbedColor(info.level));

        if (info.timestamp != null) {
            const date = new Date(info.timestamp);

            embed.setTimestamp(date);
            header = fmt`${header} | ${timestamp(date, TimestampStyles.RelativeTime)}`;
        }

        let content = header.render(true);

        if (info.stack != null) {
            const formattedStack = codeBlock(info.stack, "js").render(true);

            if (content.length + 1 + formattedStack.length > DiscordUtil.msgCharLimit) {
                fileContent = `--- Error stack:\n${info.stack}\n`;
            } else {
                content += `\n${formattedStack}`;
            }
        }

        if (info.meta != null) {
            for (const [key, value] of Object.entries(info.meta)) {
                const text = String(value);

                if (!Util.empty(text)) {
                    embed.addFields({
                        name: key,
                        value: text
                    });
                }
            }
        }

        if (info.service != null) {
            const service = String(info.service);

            if (!Util.empty(service)) {
                embed.addFields({
                    name: "service",
                    value: service
                });
            }
        }

        if (this._hasClient) {
            const username = this.client.user.displayName,
                avatar = this.client.user.displayAvatarURL();

            embed.setAuthor({
                name: username,
                iconURL: avatar
            });
        }

        const description = codeBlock(info.message).render(true);

        if (DiscordUtil.embedComponentsOverSizeLimit({ ...embed.data, description }, { total: this.charLimit })) {
            fileContent += `--- Log message:\n${info.message}`;
        } else {
            embed.setDescription(description);
        }

        const out = {
            content,
            embeds: [embed],
            ...(Util.empty(fileContent) ? {} : DiscordUtil.getFileAttach(fileContent, "log.txt"))
        };

        return out;
    }

    async _logToDiscord(info) {
        const out = this._formatLog(info);
        await this.sendLog(out);
    }

    _sendLogs = async () => {
        if (!this.initialized) {
            return;
        }

        const info = this._buffer.shift();

        if (typeof info === "undefined") {
            return;
        }

        await this._logToDiscord(info);
    };

    _handleDiscordError(err) {
        console.error("Error occured while sending message to discord:");
        console.error(err);

        if (!(err instanceof DiscordAPIError)) {
            return;
        }

        if (this.constructor._disableCodes.some(category => isErrorCode(category, err))) {
            if (typeof this.getDisabledMessage === "function") {
                const disabledMessage = this.getDisabledMessage();
                console.info(disabledMessage);
            }

            this.close();
        }
    }
}

export default BaseDiscordTransport;
