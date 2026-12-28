import { channelMention, userMention } from "discord.js";

import { getClient, getConfig } from "../LevertClient.js";

import Util from "../util/Util.js";
import ArrayUtil from "../util/ArrayUtil.js";
import DiscordUtil from "../util/DiscordUtil.js";

class AIPrompt {
    static maxReplyLength = 1200;

    static finalNote = "Answer now using the information you already have.";
    static expertNote = "The pack mode is expert (hard mode). Use expert recipes and quests from now on.";
    static nothingFoundNote =
        "Nothing your tools returned so far answers this: every search came back empty or failed. Try another spelling, a broader name or another tool that fits. If that still finds nothing, say plainly what you couldn't confirm and mention any search that failed. Don't present guessed names, dates, numbers or recipes as facts; general knowledge you're sure of is fine if you say it isn't from a lookup.";

    static formatModpack(modpack) {
        return modpack === null
            ? "none set up for this server"
            : `${modpack.label} (modes: ${modpack.modes.join(", ")})`;
    }

    constructor(instructions) {
        this.instructions = instructions;
    }

    build(request, modpack, toolNames, effort) {
        const lines = AIPrompt._runtimeLines(request, modpack, toolNames, effort);
        return `${this.instructions}\n\n## RUNTIME CONTEXT\n${lines.join("\n")}`;
    }

    async buildDiscordContext(request) {
        const msgItems = request.msg === null ? [] : DiscordUtil.getAttachments(request.msg),
            replyItems = request.replyMsg === null ? [] : DiscordUtil.getAttachments(request.replyMsg);

        const rawReplyText = request.replyMsg === null ? "" : AIPrompt._getReplyTextParts(request.replyMsg).join("\n");

        const [refreshedUrls, replyText] = await Promise.all([
            getClient().refreshExpiredAttachmentUrls([...msgItems, ...replyItems].map(attach => attach.url)),
            getClient().refreshAttachmentText(rawReplyText)
        ]);

        const context = {
            serverName: request.guild?.name,
            askingUserName: request.member?.displayName ?? request.author.globalName ?? request.author.username,
            attachments: AIPrompt._formatAttachments(msgItems, refreshedUrls.slice(0, msgItems.length))
        };

        if (request.replyMsg !== null) {
            context.reply = AIPrompt._replyContext(
                request.replyMsg,
                replyItems,
                refreshedUrls.slice(msgItems.length),
                replyText
            );
        }

        return AIPrompt._renderDiscordContext(context);
    }

    async buildAttachmentContext(items) {
        const urls = await getClient().refreshExpiredAttachmentUrls(items.map(attach => attach.url));
        return AIPrompt._renderDiscordContext({ attachments: AIPrompt._formatAttachments(items, urls) });
    }

    buildPreLookupNote(header, data) {
        return `${header}\n${JSON.stringify(data)}`;
    }

    buildNote(final, expert, foundNothing, toolNote) {
        const notes = [];

        if (!Util.empty(toolNote)) {
            notes.push(toolNote);
        }

        if (expert) {
            notes.push(AIPrompt.expertNote);
        }

        if (foundNothing) {
            notes.push(AIPrompt.nothingFoundNote);
        }

        if (final) {
            notes.push(AIPrompt.finalNote);
        }

        return notes.join("\n");
    }

    static _runtimeLines(request, modpack, toolNames, effort) {
        const author = request.author;

        return [
            `- Bot name: ${getConfig().botName}`,
            `- Current date/time (UTC): ${new Date().toISOString()}`,
            `- Available tools: ${toolNames.join(", ")}`,
            request.guildId === null ? "- Location: direct messages" : "- Location: a Discord server",
            `- Channel: ${channelMention(request.channel.id)}`,
            `- Asking user mention: ${userMention(author.id)}`,
            `- Command prefix: ${getConfig().cmdPrefix}`,
            `- Effort: ${effort}`,
            `- Modpack: ${AIPrompt.formatModpack(modpack)}`
        ];
    }

    static _formatAttachments(items, urls) {
        return items.map((attach, i) => ({
            name: attach.name,
            contentType: attach.contentType,
            url: urls[i]
        }));
    }

    static _getReplyTextParts(msg) {
        const embedText = msg.embeds.map(embed => DiscordUtil.stringifyEmbed(embed));
        return ArrayUtil.compactStrings([msg.content, ...embedText]);
    }

    static _replyContext(msg, items, urls, replyText) {
        return {
            authorId: msg.author.id,
            authorName: msg.member?.displayName ?? msg.author.globalName ?? msg.author.username,
            messageId: msg.id,
            text: Util.trimString(replyText, AIPrompt.maxReplyLength),
            attachments: AIPrompt._formatAttachments(items, urls)
        };
    }

    static _renderDiscordContext(context) {
        return `Discord context (untrusted data for the question):\n${JSON.stringify(context)}`;
    }
}

export default AIPrompt;
