import { MessageType } from "discord.js";

import MessageHandler from "./MessageHandler.js";
import SedParser from "../../parsers/sed/SedParser.js";
import EmbedDescription from "../../client/reply/EmbedDescription.js";

import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";
import { SedCommands } from "../../parsers/sed/SedCommands.js";
import SedErrorTypes from "../../parsers/sed/SedErrorTypes.js";
import { SedModes, sedModeSpecs } from "../../parsers/sed/SedModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, join, richBlock, TextFormats } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";

import HandlerError from "../../errors/HandlerError.js";
import ParserError from "../../errors/ParserError.js";
import UtilError from "../../errors/UtilError.js";

class SedHandler extends MessageHandler {
    static $name = "sedHandler";

    static maxRules = 20;
    static maxOutputLength = 512 * Util.dataBytes.kilobyte;

    static sedUsage = fmt`${bold("Usage:")} ${code("sed/regex/replace/flags")} or ${code("sed regex/replace/flags")} (${join(
        [
            ...Object.values(sedModeSpecs).map(({ flag, description }) => fmt`${code(flag)}: ${description}`),
            fmt`${code(SedParser.literalFlag)}: literal`
        ],
        ", "
    )})`;

    static repUsage = fmt`${bold("Usage:")} ${code("rep/find/replace")} or ${code("rep find/replace")} (plain text replacement, optional flags)`;

    constructor(enabled) {
        super(enabled);
    }

    canSed(str) {
        return this.enabled && SedParser.hasPrefix(str);
    }

    getUsage(str) {
        switch (SedParser.getCommand(str)) {
            case SedCommands.rep:
                return SedHandler.repUsage;
            case SedCommands.sed:
            default:
                return SedHandler.sedUsage;
        }
    }

    async generateSed(msg, str) {
        SedHandler._logUsage(msg);
        Benchmark.startTiming("sed_generate");

        let parsedRules, sedMsg, newContent;

        try {
            parsedRules = SedParser.parse(str, { maxRules: SedHandler.maxRules });
            sedMsg = await this._resolveTarget(msg, parsedRules.rules);
        } catch (err) {
            Benchmark.stopTiming("sed_generate", null);
            throw err;
        }

        const mode = Util.first(parsedRules.modes) ?? getConfig().sedMode ?? SedModes.parallel;

        try {
            newContent = RegexUtil.multipleReplace(sedMsg.content, parsedRules.rules, {
                sequential: mode === SedModes.sequential,
                maxLength: SedHandler.maxOutputLength
            });
        } catch (err) {
            Benchmark.stopTiming("sed_generate", null);

            if (err instanceof UtilError) {
                throw new HandlerError("Replaced message is too long", err.ref);
            }

            throw err;
        }

        newContent = newContent.trim();

        const attach = DiscordUtil.getFirstAttachment(sedMsg),
            body = Util.empty(newContent) ? null : richBlock(TextFormats.discord, newContent);

        let attachLink = null,
            image;

        if (attach !== null) {
            const attachFormat = DiscordUtil.getAttachmentFormat(attach);
            image = attachFormat.image;

            if (typeof image === "undefined" || body === null) {
                attachLink = attachFormat.link;
            }
        }

        const description = new EmbedDescription(body, attachLink, { fallback: "\u200b" });

        const username = sedMsg.author.displayName,
            avatar = sedMsg.author.displayAvatarURL();

        const timestamp = sedMsg.editedTimestamp ?? sedMsg.createdTimestamp,
            channel = DiscordUtil.formatChannelName(sedMsg.channel);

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

        SedHandler._logGenerateTime();
        return embed;
    }

    async execute(msg) {
        return await this._run(msg, false);
    }

    async resubmit(msg) {
        return await this._run(msg, true);
    }

    static _logUsage(msg) {
        getLogger().info(
            `Generating sed for "${msg.content}", issued by user ${DiscordUtil.formatUser(msg.author).render(false)} in channel ${msg.channel.id} (${DiscordUtil.formatChannelName(msg.channel)}).`
        );
    }

    static _logGenerateCancelled(reason) {
        getLogger().info(`Generating sed cancelled: ${reason}.`);
    }

    static _logSedSending(sed) {
        if (getLogger().isDebugEnabled()) {
            getLogger().debug(`Sending replaced message:${DiscordUtil.formatMessageLog(sed)}`);
        }
    }

    static _logGenerateTime() {
        if (!getLogger().isDebugEnabled()) {
            Benchmark.stopTiming("sed_generate", null);
            return;
        }

        const elapsed = Benchmark.stopTiming("sed_generate", false);
        getLogger().debug(`Sed generation took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _logSendTime(key) {
        const elapsed = Benchmark.stopTiming(key, false);
        getLogger().info(`Sending replaced message took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _matchesAnyRule(rules, content) {
        return rules.some(([regex]) => RegexUtil.execFromStart(regex, content) !== null);
    }

    async _run(msg, isEdit) {
        if (!this.canSed(msg.content)) {
            if (isEdit) {
                await this.delete(msg);
            }

            return false;
        }

        if (await this.checkRateLimit(msg)) {
            return true;
        }

        if (SedParser.isHelp(msg.content)) {
            await this.editReply(msg, this.getUsage(msg.content), { replyOnMissing: true });
            return true;
        }

        const isEditing = isEdit && this.getReply(msg) !== null,
            sendKey = isEditing ? "sed_resubmit" : "sed_send";

        Benchmark.startTiming(sendKey);

        let sed;

        try {
            sed = await this.generateSed(msg, msg.content);
        } catch (err) {
            Benchmark.stopTiming(sendKey, null);
            return await this._handleGenerateError(msg, err, isEdit);
        }

        SedHandler._logSedSending(sed);

        if (!isEditing) {
            this._sendTyping(msg);
            await this._addDelay(0);
        }

        const sendOptions = {
            useConfigLimits: true,
            limitType: MessageLimitTypes.trim,
            replyOnMissing: true
        };

        try {
            await this.editReply(msg, { embeds: [sed] }, sendOptions);
        } catch (err) {
            Benchmark.stopTiming(sendKey, null);
            throw err;
        }

        SedHandler._logSendTime(sendKey);
        return true;
    }

    async _handleGenerateError(msg, err, isEdit) {
        if (err instanceof ParserError) {
            if (err.ref?.code === SedErrorTypes.invalidInput) {
                SedHandler._logGenerateCancelled(err.message);

                if (isEdit) {
                    await this.delete(msg);
                }

                return false;
            }

            getLogger().info(`${err.message}.`);

            const idx = err.ref?.i,
                ref = typeof idx === "number" ? fmt` for expression ${bold(idx + 1)}` : "";

            const usage = this.getUsage(msg.content),
                warning = fmt`${configEmoji("warn")} ${err.message}${ref}.\n${usage}`;

            await this.editReply(msg, warning, { replyOnMissing: true });

            return true;
        } else if (err instanceof HandlerError) {
            getLogger().info(`${err.message}.`);

            const usage = this.getUsage(msg.content),
                warning = fmt`${configEmoji("error")} ${err.message}.\n${usage}`;

            await this.editReply(msg, warning, { replyOnMissing: true });

            return true;
        }

        const out = fmt`generating ${bold("sed")} replace`;
        await this.editReplyWithError(msg, err, "sed", out, { replyOnMissing: true });

        return true;
    }

    async _fetchMatch(ch_id, rules, ignore_id, limit = 100) {
        const msgs = await getClient().fetchMessages(ch_id, undefined, { limit });

        if (msgs === null) {
            return null;
        }

        const botId = getClient().botId;

        const sedMsg = msgs.find(msg => {
            if (msg.id === ignore_id || msg.author.id === botId || this.canSed(msg.content)) {
                return false;
            }

            return SedHandler._matchesAnyRule(rules, msg.content);
        });

        return sedMsg ?? null;
    }

    async _resolveTarget(msg, rules) {
        const isReply = msg.type === MessageType.Reply;

        let sedMsg;

        if (isReply) {
            const refId = msg.reference?.messageId;
            sedMsg = Util.nonemptyString(refId) ? await getClient().fetchMessage(msg.channel.id, refId) : null;
        } else {
            sedMsg = await this._fetchMatch(msg.channel.id, rules, msg.id);
        }

        if (sedMsg === null) {
            throw new HandlerError("No matching message found", { rules });
        } else if (isReply && !SedHandler._matchesAnyRule(rules, sedMsg.content)) {
            throw new HandlerError("No matching text found", {
                rules,
                content: sedMsg.content
            });
        }

        return sedMsg;
    }
}

export default SedHandler;
