import RE2 from "re2";
import { MessageType, EmbedBuilder } from "discord.js";

import MessageHandler from "./MessageHandler.js";
import { ScriptCommandType } from "../../parsers/command/type/index.js";

import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";
import SedErrorTypes from "./SedErrorTypes.js";

import { getClient, getLogger } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, paragraphs, richBlock, TextFormats } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";

import HandlerError from "../../errors/HandlerError.js";

class SedHandler extends MessageHandler {
    static $name = "sedHandler";

    static sedUsage = fmt`${bold("Usage:")} ${code("sed/regex/replace/flags (optional)")}`;
    static sedRegex =
        /(?:^sed\/|\s+\/)(?<regex_text>(?:\\.|[^/])+)\/(?<replace>(?:\\.|[^/])*)\/?(?<flags_text>(?:\\.|[^/])+?)?(?=\s|$)/gi;
    static defaultFlags = "i";

    constructor(enabled) {
        super(enabled);
    }

    canSed(str) {
        if (!this.enabled || typeof str !== "string") {
            return false;
        }

        return str.toLowerCase().startsWith("sed/");
    }

    async generateSed(msg, str) {
        SedHandler._logUsage(msg);
        Benchmark.startTiming("sed_generate");

        let rules, singleRule, sedMsg;

        try {
            [rules, singleRule] = SedHandler._parseRules(str);
            sedMsg = await this._resolveTarget(msg, rules);
        } catch (err) {
            Benchmark.stopTiming("sed_generate", null);
            throw err;
        }

        const replacedContent = singleRule
            ? sedMsg.content.replace(...Util.first(rules))
            : RegexUtil.multipleReplace(sedMsg.content, rules);

        const attach = DiscordUtil.getFirstAttachment(sedMsg);

        let attachLink = null,
            image;

        if (attach !== null) {
            const attachFormat = DiscordUtil.getAttachmentFormat(attach);
            image = attachFormat.image;

            if (typeof image === "undefined" || Util.empty(replacedContent.trim())) {
                attachLink = attachFormat.link;
            }
        }

        const embedLimits = this.delivery.renderer.getLimits(true).embed,
            description = SedHandler._formatDescription(replacedContent, attachLink, embedLimits);

        const username = sedMsg.author.displayName,
            avatar = sedMsg.author.displayAvatarURL();

        const timestamp = sedMsg.editedTimestamp ?? sedMsg.createdTimestamp,
            channel = DiscordUtil.formatChannelName(sedMsg.channel);

        const embed = new EmbedBuilder()
            .setAuthor({
                name: username,
                iconURL: avatar
            })
            .setDescription(description)
            .setTimestamp(timestamp)
            .setFooter({
                text: `From ${channel}`
            });

        if (typeof image !== "undefined") {
            embed.setImage(image);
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

    static _parsePattern(str = "") {
        const body = ScriptCommandType.parse(str).body;
        return body.replace(/\\(.)/g, (match, char) => (char === "/" ? "/" : match));
    }

    static _parseRule(match, expIndex) {
        const regexText = SedHandler._parsePattern(match.groups.regex_text),
            replace = SedHandler._parsePattern(match.groups.replace);

        const rawFlags = match.groups.flags_text ?? SedHandler.defaultFlags,
            flags = ScriptCommandType.parse(rawFlags).body.toLowerCase();

        if (!RegexUtil.validFlags(flags) || flags.includes("y")) {
            throw new HandlerError("Invalid regex flags", {
                code: SedErrorTypes.invalidFlags,
                i: expIndex,
                flagsText: flags
            });
        }

        try {
            const regex = new RE2(regexText, flags);
            return [regex, replace];
        } catch (err) {
            if (err instanceof SyntaxError) {
                throw new HandlerError("Invalid regex or flags", {
                    code: SedErrorTypes.invalidRegex,
                    i: expIndex,
                    regexText,
                    flagsText: flags
                });
            }

            throw err;
        }
    }

    static _parseRules(str) {
        const matches = Array.from(str.matchAll(SedHandler.sedRegex));

        if (Util.empty(matches)) {
            throw new HandlerError("Invalid input string", {
                code: SedErrorTypes.invalidInput,
                str
            });
        }

        const singleRule = Util.single(matches),
            rules = matches.map((match, i) => SedHandler._parseRule(match, singleRule ? undefined : i));

        return [rules, singleRule];
    }

    static _matchesAnyRule(rules, content) {
        return rules.some(([regex]) => RegexUtil.execFromStart(regex, content) !== null);
    }

    static _formatDescription(replacedContent, link, embedLimits) {
        if (Util.empty(replacedContent.trim())) {
            return link === null ? "\u200b" : link.render(true);
        }

        let body = replacedContent;

        if (link !== null) {
            const [embedChar, embedLine] = embedLimits,
                linkText = link.render(true);

            if (embedLine !== null) {
                const lineBudget = Math.max(1, embedLine - Util.countLines(linkText) - 1);
                body = Util.trimString(body, null, lineBudget);
            }

            if (embedChar !== null) {
                const maxBody = embedChar - linkText.length - 2,
                    preview = body.slice(0, Math.max(0, maxBody)),
                    mentionPad = DiscordUtil.escapeMassMentions(preview).length - preview.length;

                const charBudget = maxBody - mentionPad;

                if (charBudget < 5) {
                    return linkText;
                }

                body = Util.trimString(body, charBudget, null, { tight: true });
            }
        }

        const sections = [richBlock(TextFormats.discord, body)];

        if (link !== null) {
            sections.push(link);
        }

        return paragraphs(sections).render(true);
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
        if (err.name !== "HandlerError") {
            const out = fmt`generating ${bold("sed")} replace`;

            await this.editReplyWithError(msg, err, "sed", out, { replyOnMissing: true });
            return true;
        }

        if (err.ref?.code === SedErrorTypes.invalidInput) {
            SedHandler._logGenerateCancelled(err.message);

            if (isEdit) {
                await this.delete(msg);
            }

            return false;
        }

        getLogger().info(`${err.message}.`);

        let emoji;

        switch (err.ref?.code) {
            case SedErrorTypes.noMatch:
                emoji = configEmoji("error");
                break;
            default:
                emoji = configEmoji("warn");
                break;
        }

        const i = err.ref?.i,
            ref = typeof i === "number" ? fmt` for expression ${bold(i + 1)}` : "";

        const warning = fmt`${emoji} ${err.message}${ref}.\n${SedHandler.sedUsage}`;
        await this.editReply(msg, warning, { replyOnMissing: true });

        return true;
    }

    async _fetchMatch(ch_id, rules, ignore_id, limit = 100) {
        const msgs = await getClient().fetchMessages(ch_id, { limit }),
            botId = getClient().botId;

        if (msgs === null) {
            return null;
        }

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
            throw new HandlerError("No matching message found", {
                code: SedErrorTypes.noMatch,
                rules
            });
        } else if (isReply && !SedHandler._matchesAnyRule(rules, sedMsg.content)) {
            throw new HandlerError("No matching text found", {
                code: SedErrorTypes.noMatch,
                rules,
                content: sedMsg.content
            });
        }

        return sedMsg;
    }
}

export default SedHandler;
