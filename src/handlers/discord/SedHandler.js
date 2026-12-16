import RE2 from "re2";
import { MessageType, EmbedBuilder } from "discord.js";

import MessageHandler from "./MessageHandler.js";
import { ScriptCommandType } from "../../parsers/command/type/index.js";

import MessageLimitTypes from "../../client/reply/MessageLimitTypes.js";

import { getClient, getLogger } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import RegexUtil from "../../util/misc/RegexUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";

import HandlerError from "../../errors/HandlerError.js";

function parsePattern(str = "") {
    const body = ScriptCommandType.parse(str).body;
    return body.replaceAll("\\/", "/");
}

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

        const [rules, singleRule] = SedHandler._parseRules(str),
            sedMsg = await this._resolveTarget(msg, rules, singleRule);

        const replacedContent = singleRule
            ? sedMsg.content.replace(...Util.first(rules))
            : RegexUtil.multipleReplace(sedMsg.content, rules);

        const description = replacedContent || "\u200b",
            username = sedMsg.author.displayName,
            avatar = sedMsg.author.displayAvatarURL(),
            timestamp = sedMsg.editedTimestamp ?? sedMsg.createdTimestamp,
            image = DiscordUtil.getFirstAttachment(sedMsg)?.url,
            channel = DiscordUtil.formatChannelName(sedMsg.channel);

        const embed = new EmbedBuilder()
            .setAuthor({
                name: username,
                iconURL: avatar
            })
            .setDescription(description)
            .setTimestamp(timestamp)
            .setImage(image)
            .setFooter({
                text: `From ${channel}`
            });

        SedHandler._logGenerateTime();
        return embed;
    }

    async execute(msg) {
        if (!this.canSed(msg.content)) {
            return false;
        }

        if (await this.checkRateLimit(msg)) {
            return true;
        }

        Benchmark.startTiming("sed_send");

        let sed = null;

        try {
            sed = await this.generateSed(msg, msg.content);
        } catch (err) {
            if (err.name !== "HandlerError") {
                const out = fmt`generating ${bold("sed")} replace`;
                Benchmark.stopTiming("sed_send", null);
                await this.replyWithError(msg, err, "sed", out);

                return true;
            } else if (err.message.startsWith("Invalid input")) {
                Benchmark.stopTiming("sed_send", null);
                SedHandler._logGenerateCancelled(err.message);
                return false;
            }

            Benchmark.stopTiming("sed_send", null);
            getLogger().info(`${err.message}.`);

            const emoji = configEmoji(err.message.startsWith("No matching") ? "error" : "warn");

            const i = err.ref?.i,
                ref = typeof i === "number" ? fmt` for expression ${bold(i + 1)}` : "";

            await this.reply(msg, fmt`${emoji} ${err.message}${ref}.\n${SedHandler.sedUsage}`);
            return true;
        }

        SedHandler._logSedSending(sed);

        this._sendTyping(msg);
        await this._addDelay(0);

        await this.reply(
            msg,
            {
                embeds: [sed]
            },
            {
                useConfigLimits: true,
                limitType: MessageLimitTypes.trim
            }
        )
            .then(() => SedHandler._logSendTime())
            .catch(() => Benchmark.stopTiming("sed_send", null));

        return true;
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

    static _logSendTime() {
        const elapsed = Benchmark.stopTiming("sed_send", false);
        getLogger().info(`Sending replaced message took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _parseRule(match, expIndex) {
        if (!match.groups) {
            throw new HandlerError("Invalid regex args", {
                i: expIndex,
                str: Util.first(match)
            });
        }

        const regexText = parsePattern(match.groups.regex_text),
            replace = parsePattern(match.groups.replace);

        const rawFlags = match.groups.flags_text ?? SedHandler.defaultFlags,
            flags = ScriptCommandType.parse(rawFlags).body.toLowerCase();

        if (!RegexUtil.validFlags(flags)) {
            throw new HandlerError("Invalid regex flags", {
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
            throw new HandlerError("Invalid input string", str);
        }

        const singleRule = Util.single(matches),
            rules = matches.map((match, i) => SedHandler._parseRule(match, singleRule ? undefined : i));

        return [rules, singleRule];
    }

    async _fetchMatch(ch_id, regex, ignore_id, limit = 100) {
        const msgs = await getClient().fetchMessages(ch_id, { limit }),
            botId = getClient().botId;

        if (msgs === null) {
            return null;
        }

        const sedMsg = msgs.find(msg => {
            if (msg.id === ignore_id || msg.author.id === botId || this.canSed(msg.content)) {
                return false;
            }

            regex.lastIndex = 0;
            return regex.test(msg.content);
        });

        return sedMsg ?? null;
    }

    async _resolveTarget(msg, rules, singleRule) {
        const mergedRegex = singleRule ? Util.first(rules)[0] : RegexUtil.getMergedRegex(rules.map(rule => rule[0]));

        const isReply = msg.type === MessageType.Reply,
            sedMsg = isReply
                ? await getClient().fetchMessage(msg.channel.id, msg.reference.messageId)
                : await this._fetchMatch(msg.channel.id, mergedRegex, msg.id);

        if (sedMsg === null) {
            throw new HandlerError("No matching message found", {
                regex: mergedRegex
            });
        } else if (isReply && !mergedRegex.test(sedMsg.content)) {
            throw new HandlerError("No matching text found", {
                regex: mergedRegex,
                content: sedMsg.content
            });
        }

        return sedMsg;
    }
}

export default SedHandler;
