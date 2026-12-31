import path from "node:path";

import { EmbedBuilder, ChannelType, AttachmentBuilder, PermissionsBitField, userMention } from "discord.js";

import DiscordUpload from "../client/reply/DiscordUpload.js";
import TextAttachment from "../client/reply/TextAttachment.js";
import PreparedDiscordPart from "../client/reply/PreparedDiscordPart.js";
import ReplyView from "../structures/views/ReplyView.js";
import RawReplyComponent from "../structures/components/RawReplyComponent.js";
import AttachmentComponent from "../structures/components/AttachmentComponent.js";

import { BinaryExtensions, TextExtensions } from "./misc/FileExtensions.js";

import FormattedText from "../structures/text/FormattedText.js";
import { fmt, bold, code, codeBlock, link, literal } from "../structures/text/format.js";

import Util from "./Util.js";
import LoggerUtil from "./LoggerUtil.js";
import TypeTester from "./TypeTester.js";
import ObjectUtil from "./ObjectUtil.js";
import ArrayUtil from "./ArrayUtil.js";
import EmbedLimits from "./discord/EmbedLimits.js";
import EmbedMeasurer from "./discord/EmbedMeasurer.js";
import EmbedTrimmer from "./discord/EmbedTrimmer.js";
import UnicodeUtil from "./misc/UnicodeUtil.js";
import HTTPUtil from "./vm/HTTPUtil.js";

import UtilError from "../errors/UtilError.js";

let DiscordUtil = {
    msgCharLimit: 2000,
    msgFileLimit: 10,
    embedCharLimit: 4096,

    readMessagePermissions: PermissionsBitField.Flags.ViewChannel | PermissionsBitField.Flags.ReadMessageHistory,

    threadChannelTypes: new Set([ChannelType.PublicThread, ChannelType.PrivateThread]),

    userIdRegex: /\d{17,20}/g,
    // userIdRegex: /[A-Za-z0-9]{24,30}/g,

    findUserIds: str => {
        const matches = Array.from(str.matchAll(DiscordUtil.userIdRegex));
        return matches.map(match => match[0]);
    },

    channelMentionRegex: /<#(\d{17,20})>/g,

    findChannelIds: str => {
        const matches = Array.from(str.matchAll(DiscordUtil.channelMentionRegex));
        return matches.map(match => match[1]);
    },

    mentionRegex: /<@!?(\d{17,20})>/g,
    // mentionRegex: /<@([A-Za-z0-9]{24,30})>/g,

    findMentions: str => {
        const matches = Array.from(str.matchAll(DiscordUtil.mentionRegex));
        return matches.map(match => match[1]);
    },

    parseChannelId: value => {
        const text = String(value ?? "");
        return Util.first(DiscordUtil.findChannelIds(text)) ?? Util.first(DiscordUtil.findUserIds(text)) ?? null;
    },

    parseUserId: value => Util.first(DiscordUtil.findUserIds(String(value ?? ""))) ?? null,

    parseUserToken: text => {
        if (!Util.nonemptyString(text)) {
            return null;
        }

        text = text.trim();

        const id = DiscordUtil.parseUserId(text);
        return id !== null && [id, `<@${id}>`, `<@!${id}>`].includes(text) ? id : null;
    },

    formatUser: (user, id = null, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const format = options.format ?? "default",
            possessive = options.possessive ?? false;

        let username = null,
            nickname = options.nickname ?? null;

        if (TypeTester.isObject(user)) {
            const targetUser = TypeTester.isObject(user.user) && !("username" in user) ? user.user : user;

            username = targetUser.username ?? null;
            id = targetUser.id ?? user.id ?? id;
            nickname ??= user.nickname ?? null;
        } else if (id !== null) {
            username = user;
        } else {
            id = user;
        }

        if (id === "0" || (Util.empty(id) && Util.empty(username))) {
            return literal("invalid");
        }

        switch (format) {
            case "owner": {
                if (Util.empty(username)) {
                    return fmt`${code(id)}${possessive ? "'s" : ""}`;
                }

                const base = fmt`${code(username)}${possessive ? "'s" : ""}`;

                if (!Util.nonemptyString(nickname)) {
                    return base;
                }

                return fmt`${base} (also known as ${bold(nickname)})`;
            }

            case "default": {
                if (Util.nonemptyString(username)) {
                    const name = fmt`${username}${possessive ? "'s" : ""}`;
                    return Util.nonemptyString(id) ? fmt`${name} (${code(id)})` : name;
                }

                return fmt`${code(id)}${possessive ? "'s" : ""}`;
            }

            default:
                throw new UtilError("Invalid user format: " + format, format);
        }
    },

    codeblockRegex: /(?<!\\)(?:`{3}([\S]+\r?\n)?([\s\S]*?)`{3}|`([^`\r\n]+)`)/g,

    findCodeblocks: str => {
        const matches = str.matchAll(DiscordUtil.codeblockRegex);
        return Array.from(matches).map(match => [match.index, match.index + match[0].length]);
    },

    _massMentionRegex: /@(everyone|here)/g,

    escapeMassMentions: str => {
        if (typeof str !== "string" || !str.includes("@")) {
            return str;
        }

        const codeblocks = DiscordUtil.findCodeblocks(str);

        return str.replaceAll(DiscordUtil._massMentionRegex, (mention, _, offset) => {
            const inCodeblock = codeblocks.some(([start, end]) => offset >= start && offset < end);

            let i = offset;

            while (i > 0 && str[i - 1] === "\\") {
                i--;
            }

            const escaped = (offset - i) % 2 !== 0;
            return inCodeblock || escaped ? mention : "\\" + mention;
        });
    },

    maskCodeblocks: (str, mask = " ") => {
        return Util.maskRanges(str, DiscordUtil.findCodeblocks(str), mask);
    },

    getFileAttach: (data, name = "message.txt") => {
        const source = DiscordUpload.resolveData(data),
            attachment = new AttachmentBuilder(source, { name });

        return {
            files: [attachment]
        };
    },

    formatErrorEmbed: (header, err, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const filename = options.filename ?? "error.js",
            charLimit = options.charLimit ?? DiscordUtil.embedCharLimit,
            lang = options.lang ?? options.language ?? "js";

        const errMsg = Util.getErrorMessage(err),
            formatted = codeBlock(errMsg, Util.empty(lang) ? undefined : lang).render(true);

        const res = { content: header };

        if (!Util.overSizeLimits(formatted, charLimit)) {
            const embed = new EmbedBuilder().setDescription(formatted);
            res.embeds = [embed];
        } else {
            res.files = DiscordUtil.getFileAttach(errMsg, filename).files;
        }

        return res;
    },

    getMessageUrl: (sv_id, ch_id, msg_id) => {
        return HTTPUtil.joinUrl("https://www.discord.com/channels", sv_id, ch_id, msg_id);
    },

    msgUrlRegex:
        /(?:(https?:)\/\/)?(?:(www|ptb|canary)\.)?discord\.com\/channels\/(?<sv_id>\d{18,19}|@me)\/(?<ch_id>\d{18,19})(?:\/(?<msg_id>\d{18,19}))/gi,

    _msgUrlMatchResult: match => {
        if (!match) {
            return null;
        }

        const groups = match.groups;

        return {
            raw: match[0],

            protocol: match[1] ?? "",
            subdomain: match[2] ?? "",

            sv_id: groups.sv_id,
            ch_id: groups.ch_id,
            msg_id: groups.msg_id
        };
    },

    parseMessageUrl: url => {
        const match = url.match(DiscordUtil.singleMsgRegex);
        return DiscordUtil._msgUrlMatchResult(match);
    },

    findMessageUrls: str => {
        DiscordUtil.msgUrlRegex.lastIndex = 0;

        const matches = Array.from(str.matchAll(DiscordUtil.msgUrlRegex));
        return matches.map(match => DiscordUtil._msgUrlMatchResult(match));
    },

    attachUrlRegex:
        /(?<prefix>(?:(https?:)\/\/)?(cdn|media)\.discordapp\.(com|net)\/attachments\/(?<sv_id>\d+)\/(?<ch_id>\d+)\/(?<filename>[^/?#\s<>)"'`]+?)(?<ext>\.[^.?#\s<>)"'`]+)?(?=[?#\s<>)"'`]|$))(?<search>\?[^\s<>)"'`#]*)?/giu,

    _hexParamRegex: /^[0-9a-f]+$/i,

    _getHexParam: (params, key) => {
        const value = params?.get(key);
        return Util.nonemptyString(value) && DiscordUtil._hexParamRegex.test(value) ? value : undefined;
    },

    _attachUrlMatchResult: match => {
        if (!match) {
            return null;
        }

        const groups = match.groups;

        const filename = groups.filename,
            ext = groups.ext ?? "",
            search = groups.search ?? "";

        const decodedSearch = search.replaceAll("&amp;", "&"),
            params = decodedSearch.length > 1 ? new URLSearchParams(decodedSearch.slice(1)) : null;

        return {
            prefix: groups.prefix,
            protocol: match[2] ?? "",
            subdomain: match[3],
            tld: match[4],

            serverId: groups.sv_id,
            channelId: groups.ch_id,

            filename,
            ext,
            file: filename + ext,

            search,
            ex: DiscordUtil._getHexParam(params, "ex"),
            is: DiscordUtil._getHexParam(params, "is"),
            hm: DiscordUtil._getHexParam(params, "hm")
        };
    },

    isAttachmentUrl: url => {
        if (!Util.nonemptyString(url)) {
            return false;
        }

        return DiscordUtil.singleAttachRegex.test(url.trim());
    },

    parseAttachmentUrl: url => {
        if (!Util.nonemptyString(url)) {
            return null;
        }

        const match = url.trim().match(DiscordUtil.singleAttachRegex);
        return DiscordUtil._attachUrlMatchResult(match);
    },

    hasMessageUrls: str => {
        if (!Util.nonemptyString(str)) {
            return false;
        }

        DiscordUtil.msgUrlRegex.lastIndex = 0;
        return DiscordUtil.msgUrlRegex.test(str);
    },

    findAttachmentUrls: str => {
        DiscordUtil.attachUrlRegex.lastIndex = 0;

        const matches = Array.from(str.matchAll(DiscordUtil.attachUrlRegex));
        return matches.map(match => DiscordUtil._attachUrlMatchResult(match));
    },

    hasAttachmentUrls: str => {
        if (!Util.nonemptyString(str)) {
            return false;
        }

        DiscordUtil.attachUrlRegex.lastIndex = 0;
        return DiscordUtil.attachUrlRegex.test(str);
    },

    attachExpiryBufferMs: 5 * Util.durationMillis.minute,
    attachSignatureKeys: ["ex", "is", "hm"],

    _hasAttachSignature: info => {
        return info != null && DiscordUtil.attachSignatureKeys.every(key => Util.nonemptyString(info[key]));
    },

    normalizeAttachmentUrl: url => {
        if (!Util.nonemptyString(url)) {
            return "";
        }

        const trimmed = url.trim(),
            decoded = trimmed.replaceAll("&amp;", "&");

        const info = DiscordUtil.parseAttachmentUrl(decoded);

        if (info === null || Util.nonemptyString(info.protocol)) {
            return decoded;
        }

        return `https://${decoded}`;
    },

    canonicalAttachmentUrl: input => {
        const info = typeof input === "string" ? DiscordUtil.parseAttachmentUrl(input) : input;

        if (info == null) {
            return null;
        }

        const base = `https://cdn.discordapp.com/attachments/${info.serverId}/${info.channelId}/${info.file}`;
        return DiscordUtil._hasAttachSignature(info)
            ? HTTPUtil.appendQuery(base, { ex: info.ex, is: info.is, hm: info.hm })
            : base;
    },

    isAttachmentExpired: (input, now = Date.now(), bufferMs = DiscordUtil.attachExpiryBufferMs) => {
        const info = typeof input === "string" ? DiscordUtil.parseAttachmentUrl(input) : input;

        if (info == null) {
            return false;
        } else if (!DiscordUtil._hasAttachSignature(info)) {
            return true;
        }

        const expiresAt = Number.parseInt(info.ex, 16) * Util.durationMillis.second;
        return !Number.isFinite(expiresAt) || expiresAt <= now + bufferMs;
    },

    collectAttachmentUrls: (input, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const onlyExpired = options.onlyExpired ?? true,
            now = options.now ?? Date.now();

        const texts = ArrayUtil.compactStrings(input);

        return ArrayUtil.unique(
            texts
                .flatMap(text => DiscordUtil.findAttachmentUrls(text))
                .filter(info => !onlyExpired || DiscordUtil.isAttachmentExpired(info, now))
                .map(info => DiscordUtil.normalizeAttachmentUrl(info.prefix + info.search))
                .filter(Util.nonemptyString)
        );
    },

    replaceAttachmentUrlsInText: (input, replacements) => {
        if (!(replacements instanceof Map) || Util.empty(replacements)) {
            return input;
        }

        const replaceOne = text => {
            if (!Util.nonemptyString(text)) {
                return text;
            }

            DiscordUtil.attachUrlRegex.lastIndex = 0;
            return text.replace(
                DiscordUtil.attachUrlRegex,
                match => replacements.get(DiscordUtil.normalizeAttachmentUrl(match)) ?? match
            );
        };

        return Array.isArray(input) ? input.map(replaceOne) : replaceOne(input);
    },

    discordEpoch: 1420070400000,

    snowflakeFromDate: date => {
        const timestamp = date.getTime() - DiscordUtil.discordEpoch,
            snowflakeBits = BigInt(timestamp) << 22n;

        return snowflakeBits.toString(10);
    },

    dateFromSnowflake: snowflake => {
        const snowflakeBits = BigInt.asUintN(64, snowflake),
            timestamp = Number(snowflakeBits >> 22n);

        return new Date(timestamp + DiscordUtil.discordEpoch);
    },

    isThreadChannel: channel => {
        const type = TypeTester.isObject(channel) ? channel.type : channel;
        return DiscordUtil.threadChannelTypes.has(type);
    },

    hasChannelPermissions: (channel, member, permissions) => {
        if (member == null) {
            return false;
        }

        const target = DiscordUtil.isThreadChannel(channel) ? channel.parent : channel,
            perms = target?.memberPermissions(member, true) ?? null;

        return perms !== null && perms.has(permissions);
    },

    isSearchableChannel: (channel, member, me) =>
        channel.isTextBased() &&
        (member == null || DiscordUtil.hasChannelPermissions(channel, member, DiscordUtil.readMessagePermissions)) &&
        (me == null || DiscordUtil.hasChannelPermissions(channel, me, DiscordUtil.readMessagePermissions)),

    formatChannelName: (channel, currentGuild) => {
        if (channel.type === ChannelType.DM) {
            return "DMs";
        }

        const inThread = DiscordUtil.isThreadChannel(channel);

        const nameFormat = inThread
            ? `"${channel.name}" (thread of parent channel #${channel.parent?.name ?? "unknown"})`
            : `#${channel.name}`;

        const showGuild =
            typeof currentGuild !== "undefined" && channel.guild != null && channel.guild.id !== currentGuild?.id;

        return showGuild ? `${nameFormat} in ${channel.guild.name}` : nameFormat;
    },

    getEmbedData: EmbedMeasurer.getEmbedData,

    getBuiltEmbed: embed => {
        return embed instanceof EmbedBuilder ? embed.toJSON() : embed;
    },

    embedLimits: EmbedLimits,
    getEmbedSize: EmbedMeasurer.getSize,
    getEmbedComponentsSize: EmbedMeasurer.getComponentsSize,
    embedComponentsOverSizeLimit: EmbedMeasurer.checkLimits,
    embedOverSizeLimit: EmbedMeasurer.overSizeLimit,
    trimEmbed: EmbedTrimmer.trim,

    stringifyEmbed: (embed, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const useHeaders = options.headers ?? false,
            includeURLs = options.urls ?? true;

        const embedData = DiscordUtil.getEmbedData(embed);

        if (embedData == null) {
            return "";
        }

        let blocks = [];

        const titleParts = [],
            bodyParts = [],
            fieldParts = [],
            footerParts = [];

        if (!Util.empty(embedData.author?.name)) {
            const icon = includeURLs && !Util.empty(embedData.author.icon_url) ? `(${embedData.author.icon_url}) ` : "";
            titleParts.push(`${icon}${embedData.author.name}`.trim());
        }

        if (!Util.empty(embedData.title)) {
            const url = includeURLs && !Util.empty(embedData.url) ? ` (${embedData.url})` : "";
            titleParts.push(`${embedData.title}${url}`);
        }

        if (useHeaders) {
            titleParts.unshift("[Title]");
            titleParts.push("---");
        }

        blocks.push(titleParts.join("\n"));

        if (includeURLs && !Util.empty(embedData.thumbnail?.url)) {
            bodyParts.push(`(${embedData.thumbnail.url})`);
        }

        const description = EmbedMeasurer.getDescriptionText(embedData);

        if (!Util.empty(description)) {
            bodyParts.push(description);
        }

        if (includeURLs && !Util.empty(embedData.image?.url)) {
            bodyParts.push(`(${embedData.image.url})`);
        }

        if (useHeaders) {
            bodyParts.unshift("[Body]");
            bodyParts.push("---");
        }

        blocks.push(bodyParts.join("\n"));

        if (!Util.empty(embedData.fields)) {
            for (let i = 0; i < embedData.fields.length; i++) {
                const field = embedData.fields[i];

                ArrayUtil.wipeArray(fieldParts);

                if (!Util.empty(field.name)) {
                    fieldParts.push(field.name);
                }

                if (!Util.empty(field.value)) {
                    fieldParts.push(field.value);
                }

                if (useHeaders) {
                    fieldParts.unshift(`[Field ${i + 1}]`);
                    fieldParts.push("---");
                }

                blocks.push(fieldParts.join("\n"));
            }
        }

        if (!Util.empty(embedData.footer?.text)) {
            const icon = includeURLs && !Util.empty(embedData.footer.icon_url) ? `(${embedData.footer.icon_url}) ` : "";
            footerParts.push(`${icon}${embedData.footer.text}`.trim());
        }

        if (EmbedMeasurer.hasTimestamp(embedData)) {
            footerParts.push(`At ${embedData.timestamp}`);
        }

        if (useHeaders) {
            footerParts.unshift("[Footer]");
            footerParts.push("---");
        }

        blocks.push(footerParts.join("\n"));

        blocks = blocks.filter(part => !Util.empty(part));
        return blocks.join("\n\n");
    },

    _mdDelimiters: [
        { pattern: "```", length: 3 },
        { pattern: "**", length: 2 },
        { pattern: "__", length: 2 },
        { pattern: "~~", length: 2 },
        { pattern: "||", length: 2 },
        { pattern: "*", length: 1 },
        { pattern: "_", length: 1 },
        { pattern: "`", length: 1 }
    ],
    _openMarkdownSuffix: str => {
        const stack = [];

        let i = 0;

        let isEscaped = false;

        while (i < str.length) {
            if (str[i] === "\\" && !isEscaped) {
                isEscaped = true;
                i++;

                continue;
            }

            let mdFound = false;

            if (!isEscaped) {
                for (const { pattern, length } of DiscordUtil._mdDelimiters) {
                    const part = str.slice(i, i + length);

                    if (part === pattern) {
                        if (Util.last(stack) === pattern) {
                            stack.pop();
                        } else {
                            stack.push(pattern);
                        }

                        i += length;
                        mdFound = true;

                        break;
                    }
                }
            }

            if (!mdFound) {
                isEscaped = false;
                i = UnicodeUtil.advanceIndex(str, i);
            }
        }

        return stack.reverse().join("");
    },

    markdownTrimString: (str, charLimit, lineLimit, options) => {
        if (!Util.overSizeLimits(str, charLimit, lineLimit)) {
            return str;
        }

        options = ObjectUtil.guaranteeObject(options);

        const tight = options.tight ?? false;

        let trimmed = Util.trimString(str, charLimit, lineLimit, { ...options, tight }),
            suffix = DiscordUtil._openMarkdownSuffix(trimmed);

        if (tight && charLimit != null && !Util.empty(suffix) && trimmed.length + suffix.length > charLimit) {
            const newLimit = Util.clamp(charLimit - suffix.length, 0);

            trimmed = Util.trimString(str, newLimit, lineLimit, { ...options, tight: true });
            suffix = DiscordUtil._openMarkdownSuffix(trimmed);
        }

        return trimmed + suffix;
    },

    getUserSummary: (user, member = null) => {
        return {
            id: user.id,
            mention: userMention(user.id),
            username: user.username,
            displayName: member?.displayName ?? user.globalName ?? user.username,
            bot: user.bot
        };
    },

    getAttachments: msg => {
        return Array.from(msg.attachments?.values() ?? []);
    },

    getAttachmentUrls: msg => {
        return DiscordUtil.getAttachments(msg).map(attach => attach.url);
    },

    getFirstAttachment: msg => {
        return msg.file ?? Util.first(DiscordUtil.getAttachments(msg)) ?? null;
    },

    getAttachmentFormat: attach => {
        const [mediaType] = Util.splitAt(attach.contentType ?? "", "/");

        let attachType, image;

        switch (mediaType) {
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

        return {
            mediaType,
            image,
            link: link(`[${attachType} (${attach.name})]`, attach.url)
        };
    },

    rebindMessage: (msg, client) => {
        const ch_id = msg.channel.id;
        delete msg.channel;

        const channel = client.channels.cache.get(ch_id);
        Object.defineProperty(msg, "channel", { value: channel });
    },

    logAttachCharLimit: 2000,
    logAttachByteLimit: 256,

    formatMessageLog: (data, splitLength = 80, maxLength = 2500, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const redactText = options.redactText ?? LoggerUtil.redactText;

        const preview = text => {
            text = Util.trimString(text, maxLength, null, { tight: true, showDiff: true });
            return redactText(text);
        };

        const payload = Array.isArray(data) && Util.single(data) ? Util.first(data) : data,
            normalized = DiscordUtil._formatMessagePayload(payload, options);

        return LoggerUtil.formatLog(normalized, splitLength, maxLength, preview);
    },

    _isBinaryAttachment: (data, name = "") => {
        const ext = path.extname(name).toLowerCase();

        if (BinaryExtensions.has(ext)) {
            return true;
        } else if (TextExtensions.has(ext)) {
            return false;
        }

        if (typeof data === "string") {
            return false;
        } else if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
            const bytes = ArrayUtil.toBuffer(data);
            return bytes.subarray(0, Util.dataBytes.kilobyte).includes(0);
        }

        const arr = data?.data ?? data;

        if (Array.isArray(arr)) {
            const limit = Math.min(arr.length, Util.dataBytes.kilobyte);

            for (let i = 0; i < limit; i++) {
                if (arr[i] === 0) {
                    return true;
                }
            }
        }

        return false;
    },

    _formatAttachment: (file, options) => {
        const charLimit = options.charLimit ?? DiscordUtil.logAttachCharLimit,
            byteLimit = options.byteLimit ?? DiscordUtil.logAttachByteLimit;

        let name = null,
            data = null;

        if (file instanceof AttachmentBuilder) {
            name = file.name ?? "attachment";
            data = file.attachment;
        } else if (file instanceof AttachmentComponent) {
            name = file.name ?? "attachment";
            data = file.source;
        } else if (file instanceof TextAttachment) {
            name = "message.txt";
            data = file;
        } else if (ArrayBuffer.isView(file) || file instanceof ArrayBuffer) {
            name = "attachment.bin";
            data = file;
        } else if (TypeTester.isObject(file)) {
            name = file.name ?? "attachment";
            data = file.attachment ?? file.data;
        } else {
            return file;
        }

        if (typeof data === "string" || data instanceof TextAttachment) {
            const size = file.size ?? data.byteLength ?? Util.getByteLength(data);

            data = data.toString();
            data = Util.trimString(data, charLimit, null, { showDiff: true });

            return { name, size, data };
        } else if (typeof data === "function" || typeof data?.[Symbol.asyncIterator] === "function") {
            return { name, size: file.size, data: "[stream]" };
        }

        if (DiscordUtil._isBinaryAttachment(data, name)) {
            const binary = LoggerUtil.formatBinary(data, {
                byteLimit,
                allowArray: true
            });

            if (binary !== null) {
                const size = file.size ?? binary.size;
                return { name, size, data: binary.data };
            }
        }

        const size = file.size ?? Util.getByteLength(data);

        let text = null;

        if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
            const buf = ArrayUtil.toBuffer(data);
            text = buf.toString("utf8", 0, charLimit * 2);
        } else if (TypeTester.isObject(data)) {
            text = data.constructor.name;
        } else if (data != null) {
            text = String(data);
        }

        const res = { name, size };

        if (text !== null) {
            res.data = Util.trimString(text, charLimit, null, {
                showDiff: true
            });
        }

        return res;
    },

    _formatMessagePayload: (data, options) => {
        if (data == null) {
            return null;
        } else if (data instanceof FormattedText) {
            return data.render(false);
        } else if (data instanceof ReplyView) {
            const parts = data.parts.map(part => DiscordUtil._formatMessagePayload(part, options));
            return { parts };
        } else if (data instanceof RawReplyComponent) {
            return DiscordUtil._formatMessagePayload(data.data, options);
        } else if (data instanceof PreparedDiscordPart) {
            return DiscordUtil._formatMessagePayload(data.render(), options);
        } else if (
            data instanceof AttachmentBuilder ||
            data instanceof AttachmentComponent ||
            data instanceof TextAttachment ||
            ArrayBuffer.isView(data) ||
            data instanceof ArrayBuffer
        ) {
            return DiscordUtil._formatAttachment(data, options);
        } else if (data instanceof EmbedBuilder) {
            return DiscordUtil.getBuiltEmbed(data);
        } else if (Array.isArray(data)) {
            return data.map(item => DiscordUtil._formatMessagePayload(item, options));
        } else if (TypeTester.isObject(data)) {
            const res = { ...data };

            if (res.content instanceof FormattedText) {
                res.content = res.content.render(false);
            }

            if (Array.isArray(res.files)) {
                res.files = res.files.map(file => DiscordUtil._formatAttachment(file, options));
            } else if (res.files != null) {
                res.files = DiscordUtil._formatAttachment(res.files, options);
            }

            if (Array.isArray(res.embeds)) {
                res.embeds = res.embeds.map(embed => DiscordUtil.getBuiltEmbed(embed));
            } else if (res.embeds != null) {
                res.embeds = DiscordUtil.getBuiltEmbed(res.embeds);
            }

            return res;
        } else {
            return data;
        }
    }
};

{
    DiscordUtil.parseScriptRegex = new RegExp(`^${DiscordUtil.codeblockRegex.source}$`);
    DiscordUtil.singleMsgRegex = new RegExp(`^${DiscordUtil.msgUrlRegex.source}$`, "i");
    DiscordUtil.singleAttachRegex = new RegExp(`^(?:${DiscordUtil.attachUrlRegex.source})$`, "iu");
}

DiscordUtil = Object.freeze(DiscordUtil);
export default DiscordUtil;
