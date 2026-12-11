import { ChannelType, EmbedBuilder } from "discord.js";

import MessageHandler from "./MessageHandler.js";

import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";
import { ignoredPreviewErrors } from "./PreviewErrorMessages.js";

import { getClient, getConfig, getEmoji, getLogger } from "../../LevertClient.js";

import { link, paragraphs, rich } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";

import HandlerError from "../../errors/HandlerError.js";

class PreviewHandler extends MessageHandler {
    static $name = "previewHandler";

    constructor(enabled) {
        const minResponseTime = Math.max(0, getConfig().minResponseTime);

        super(enabled, true, false, {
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
            throw new HandlerError("Invalid input string", str);
        }

        PreviewHandler._logUsage(msg, str);
        Benchmark.startTiming("preview_generate");

        const [prevMsg, sv_id, ch_id, msg_id] = await this._resolveTarget(msg, match);

        const body = Util.trimString(prevMsg.content, ...this.delivery.renderer.getLimits(true, true).outTrim);

        const sections = [];
        let image;

        if (!Util.empty(body)) {
            sections.push(rich("discord", body, body));
        }

        if (!Util.empty(prevMsg.attachments)) {
            let attach = prevMsg.attachments.first(),
                attachType = "";

            switch (Util.splitAt(attach.contentType ?? "", "/")[0]) {
                case "image":
                    attachType = "Image";
                    image = attach.url;
                    break;
                case "video":
                    attachType = "Video";
                    break;
                default:
                    attachType = "Attachment";
                    break;
            }

            if (Util.empty(sections)) {
                const prefix = Util.empty(attachType) ? "" : attachType + " ";
                sections.push(link(`[${prefix}(${attach.name})]`, attach.url));
            }
        }

        if (prevMsg.channel.type !== ChannelType.DM) {
            const msgUrl = DiscordUtil.getMessageUrl(sv_id, ch_id, msg_id);
            sections.push(link("[Jump to Message]", msgUrl));
        }

        const content = paragraphs(sections).render(true);

        let channel = DiscordUtil.formatChannelName(prevMsg.channel);

        if (typeof prevMsg.guild !== "undefined" && prevMsg.guild.id !== sv_id) {
            channel += ` in ${prevMsg.guild.name}`;
        }

        const username = prevMsg.author.displayName,
            avatar = prevMsg.author.displayAvatarURL(),
            timestamp = prevMsg.editedTimestamp ?? prevMsg.createdTimestamp;

        const embed = new EmbedBuilder()
            .setAuthor({
                name: username,
                iconURL: avatar
            })
            .setDescription(content)
            .setTimestamp(timestamp)
            .setImage(image)
            .setFooter({
                text: `From ${channel}`
            });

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

        let preview = null;
        Benchmark.startTiming("preview_send");

        try {
            preview = await this.generatePreview(msg, msg.content);
        } catch (err) {
            if (err.name !== "HandlerError") {
                Benchmark.stopTiming("preview_send", null);

                await this.replyWithError(msg, err, "preview", "generating preview");
                return true;
            } else if (ignoredPreviewErrors.some(str => err.message.includes(str))) {
                Benchmark.stopTiming("preview_send", null);

                PreviewHandler._logGenerateCancelled(err.message);
                return false;
            }

            Benchmark.stopTiming("preview_send", null);

            getLogger().info(`${err.message}.`);

            await this.reply(msg, `${getEmoji("warn")} ${err.message}.`);
            return true;
        }

        PreviewHandler._logPreviewSending(preview);

        this._sendTyping(msg);
        await this._addDelay(0);

        await this.reply(
            msg,
            {
                embeds: [preview]
            },
            {
                limitType: MessageLimitTypes.none
            }
        )
            .then(() => PreviewHandler._logSendTime())
            .catch(() => Benchmark.stopTiming("preview_send", null));

        return true;
    }

    static _logUsage(msg, str) {
        getLogger().info(
            `Generating preview for "${Util.first(str.match(DiscordUtil.msgUrlRegex))}", issued by user ${DiscordUtil.formatUser(msg.author).render(false)} in channel ${msg.channel.id} (${DiscordUtil.formatChannelName(msg.channel)}).`
        );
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
                sv_id,
                ch_id,
                msg_id
            });
        }

        return [prevMsg, sv_id, ch_id, msg_id];
    }
}
export default PreviewHandler;
