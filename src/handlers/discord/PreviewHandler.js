import { ChannelType } from "discord.js";

import MessageHandler from "./MessageHandler.js";
import EmbedDescription from "../../client/reply/EmbedDescription.js";

import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";
import PreviewErrorTypes from "./PreviewErrorTypes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, configEmoji, link, paragraphs, richBlock, TextFormats } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";

import HandlerError from "../../errors/HandlerError.js";

class PreviewHandler extends MessageHandler {
    static $name = "previewHandler";

    constructor(enabled) {
        const minResponseTime = Math.max(0, getConfig().minResponseTime);

        super(enabled, true, {
            minResponseTime: minResponseTime + 0.5 * Util.durationMillis.second
        });
    }

    canPreview(str) {
        if (!this.enabled || typeof str !== "string") {
            return false;
        }

        DiscordUtil.msgUrlRegex.lastIndex = 0;
        return DiscordUtil.msgUrlRegex.test(str);
    }

    removeLink(str) {
        return str.replace(DiscordUtil.msgUrlRegex, "");
    }

    async generatePreview(msg, str) {
        const match = Util.first(DiscordUtil.findMessageUrls(str));

        if (typeof match === "undefined") {
            throw new HandlerError("Invalid input string", {
                code: PreviewErrorTypes.invalidInput,
                input: str
            });
        }

        PreviewHandler._logUsage(msg, match.raw);
        Benchmark.startTiming("preview_generate");

        let prevMsg;

        try {
            prevMsg = await this._resolveTarget(msg, match);
        } catch (err) {
            Benchmark.stopTiming("preview_generate", null);
            throw err;
        }

        const { sv_id: guildId, ch_id: channelId, msg_id: messageId } = match;

        const attach = DiscordUtil.getFirstAttachment(prevMsg);
        const body = Util.empty(prevMsg.content) ? null : richBlock(TextFormats.discord, prevMsg.content);

        const suffixParts = [];

        let image;

        if (attach !== null) {
            const attachFormat = DiscordUtil.getAttachmentFormat(attach);
            image = attachFormat.image;

            if (typeof image === "undefined" || body === null) {
                suffixParts.push(attachFormat.link);
            }
        }

        if (prevMsg.channel.type !== ChannelType.DM) {
            const msgUrl = DiscordUtil.getMessageUrl(prevMsg.guild?.id ?? guildId, channelId, messageId);
            suffixParts.push(link("[Jump to Message]", msgUrl));
        }

        const suffix = Util.empty(suffixParts) ? null : paragraphs(suffixParts),
            description = new EmbedDescription(body, suffix);

        let channel = DiscordUtil.formatChannelName(prevMsg.channel);

        if (prevMsg.guild != null && prevMsg.guild.id !== msg.guild?.id) {
            channel += ` in ${prevMsg.guild.name}`;
        }

        const username = prevMsg.author.displayName,
            avatar = prevMsg.author.displayAvatarURL();

        const timestamp = prevMsg.editedTimestamp ?? prevMsg.createdTimestamp;

        const embed = {
            author: {
                name: username,
                icon_url: avatar
            },
            description,
            footer: {
                text: `From ${channel}`
            }
        };

        if (timestamp != null) {
            embed.timestamp = new Date(timestamp).toISOString();
        }

        if (typeof image !== "undefined") {
            embed.image = { url: image };
        }

        PreviewHandler._logGenerateTime();
        return embed;
    }

    async execute(msg) {
        if (!this.canPreview(msg.content)) {
            return false;
        }

        if (await this.checkRateLimit(msg)) {
            return true;
        }

        let preview;
        const start = performance.now();

        Benchmark.startTiming("preview_send");

        try {
            preview = await this.generatePreview(msg, msg.content);
        } catch (err) {
            Benchmark.stopTiming("preview_send", null);

            if (err.name !== "HandlerError") {
                await this.replyWithError(msg, err, "preview", "generating preview");
                return true;
            } else if (PreviewErrorTypes.has(err.ref?.code)) {
                PreviewHandler._logGenerateCancelled(err.message);
                return false;
            } else {
                getLogger().info(`${err.message}.`);

                await this.reply(msg, fmt`${configEmoji("warn")} ${err.message}.`);
                return true;
            }
        }

        PreviewHandler._logPreviewSending(preview);

        this._sendTyping(msg);
        await this._addDelay(start, false);

        try {
            await this.reply(
                msg,
                {
                    embeds: [preview]
                },
                {
                    useConfigLimits: true,
                    limitType: MessageLimitTypes.trim
                }
            );
        } catch (err) {
            Benchmark.stopTiming("preview_send", null);
            throw err;
        }

        PreviewHandler._logSendTime();
        return true;
    }

    static _logUsage(msg, url) {
        getLogger().info(`Generating preview for "${url}", issued by ${PreviewHandler._formatMessageOrigin(msg)}.`);
    }

    static _logGenerateCancelled(reason) {
        getLogger().info(`Generating preview cancelled: ${reason}.`);
    }

    static _logPreviewSending(preview) {
        if (getLogger().isDebugEnabled()) {
            getLogger().debug(`Sending preview:${DiscordUtil.formatMessageLog(preview)}`);
        }
    }

    static _logGenerateTime() {
        if (!getLogger().isDebugEnabled()) {
            Benchmark.stopTiming("preview_generate", null);
            return;
        }

        const elapsed = Benchmark.stopTiming("preview_generate", false);
        getLogger().debug(`Preview generation took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _logSendTime() {
        const elapsed = Benchmark.stopTiming("preview_send", false);
        getLogger().info(`Sending preview took ${Util.formatNumber(elapsed)} ms.`);
    }

    async _resolveTarget(msg, match) {
        const { sv_id, ch_id, msg_id } = match;

        const prevMsg = await getClient().fetchMessage(ch_id, msg_id, {
            user_id: msg.author.id,
            checkAccess: true
        });

        if (prevMsg === null) {
            throw new HandlerError("Preview message not found", {
                code: PreviewErrorTypes.notFound,
                sv_id,
                ch_id,
                msg_id
            });
        }

        return prevMsg;
    }
}

export default PreviewHandler;
