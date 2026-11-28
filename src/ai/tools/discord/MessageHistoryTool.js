import { userMention } from "discord.js";

import AITool from "../AITool.js";

import { getClient } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import DiscordUtil from "../../../util/DiscordUtil.js";

import AIError from "../../../errors/AIError.js";

class MessageHistoryTool extends AITool {
    static pageSize = 100;
    static maxContentLength = 500;

    async fetchHistory(session, options) {
        options = ObjectUtil.guaranteeObject(options);

        const pages = options.pages ?? 1,
            pageSize = options.pageSize ?? MessageHistoryTool.pageSize;

        const request = session.request,
            channelId = this.resolveChannelId(options.channelId) ?? request.channel.id;

        const msgs = [];

        let before = options.before;

        for (let i = 0; i < pages; i++) {
            const batch = await getClient().fetchMessages(
                channelId,
                { checkAccess: true, user_id: request.author.id },
                { limit: pageSize, before }
            );

            if (batch === null) {
                throw new AIError("That channel can't be read (it doesn't exist, or you can't access it)", channelId);
            }

            const sorted = Array.from(batch.values()).sort((a, b) => b.createdTimestamp - a.createdTimestamp);
            msgs.push(...sorted.filter(msg => msg.id !== request.msg?.id));

            if (sorted.length < pageSize) {
                break;
            }

            before = Util.last(sorted).id;
        }

        return msgs;
    }

    async formatMessages(msgs) {
        const client = getClient(),
            rawAttachments = msgs.map(msg => DiscordUtil.getAttachmentUrls(msg));

        const [contents, refreshedUrls] = await Promise.all([
            client.refreshAttachmentText(msgs.map(msg => msg.content ?? "")),
            client.refreshExpiredAttachmentUrls(rawAttachments.flat())
        ]);

        let urlOffset = 0;

        return msgs.map((msg, i) => {
            const count = rawAttachments[i].length,
                attachments = refreshedUrls.slice(urlOffset, urlOffset + count);

            urlOffset += count;
            return this.formatMessage(msg, contents[i], attachments);
        });
    }

    formatMessage(msg, content = msg.content, attachments = DiscordUtil.getAttachmentUrls(msg)) {
        return {
            id: msg.id,
            source: msg.url,
            channelId: msg.channelId,
            author: {
                id: msg.author.id,
                mention: userMention(msg.author.id),
                name: msg.member?.displayName ?? msg.author.username,
                bot: msg.author.bot
            },
            createdAt: msg.createdAt.toISOString(),
            content: Util.trimString(content, MessageHistoryTool.maxContentLength),
            attachments
        };
    }

    resolveChannelId(id) {
        const text = String(id ?? "");
        return Util.first(DiscordUtil.findChannelIds(text)) ?? Util.first(DiscordUtil.findUserIds(text)) ?? null;
    }

    parseUserId(id) {
        return Util.first(DiscordUtil.findUserIds(String(id ?? ""))) ?? null;
    }
}

export default MessageHistoryTool;
