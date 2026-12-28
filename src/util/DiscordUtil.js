import path from "node:path";

import { EmbedBuilder, ChannelType, AttachmentBuilder, PermissionsBitField, userMention } from "discord.js";

import DiscordUpload from "../client/reply/DiscordUpload.js";
import EmbedDescription from "../client/reply/EmbedDescription.js";
import TextAttachment from "../client/reply/TextAttachment.js";
import PreparedDiscordPart from "../client/reply/PreparedDiscordPart.js";
import ReplyView from "../structures/views/ReplyView.js";
import RawReplyComponent from "../structures/components/RawReplyComponent.js";
import AttachmentComponent from "../structures/components/AttachmentComponent.js";

import EmbedCountAreas from "./EmbedCountAreas.js";
import CountTypes from "./CountTypes.js";
import { BinaryExtensions, TextExtensions } from "./misc/FileExtensions.js";

import FormattedText from "../structures/text/FormattedText.js";
import { fmt, bold, code, codeBlock, link, literal } from "../structures/text/format.js";

import Util from "./Util.js";
import LoggerUtil from "./LoggerUtil.js";
import TypeTester from "./TypeTester.js";
import ObjectUtil from "./ObjectUtil.js";
import ArrayUtil from "./ArrayUtil.js";
import HTTPUtil from "./vm/HTTPUtil.js";

import UtilError from "../errors/UtilError.js";

let DiscordUtil = {
    msgCharLimit: 2000,
    msgFileLimit: 10,
    msgEmbedLimit: 10,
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

    formatUser: (user, id = null, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const format = options.format ?? "default",
            possessive = options.possessive ?? false;

        let username = null,
            nickname = options.nickname ?? null;

        if (TypeTester.isObject(user)) {
            const targetUser = user.user ?? user;

            username = targetUser.username;
            id = targetUser.id ?? id;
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

        DiscordUtil.singleAttachRegex.lastIndex = 0;
        return DiscordUtil.singleAttachRegex.test(url.trim());
    },

    parseAttachmentUrl: url => {
        const match = url.match(DiscordUtil.singleAttachRegex);
        return DiscordUtil._attachUrlMatchResult(match);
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

        const inThread = DiscordUtil.isThreadChannel(channel),
            hasGuild = [currentGuild, channel.guild].every(obj => typeof obj !== "undefined");

        const nameFormat = inThread
            ? `"${channel.name}" (thread of parent channel #${channel.parent?.name ?? "unknown"})`
            : `#${channel.name}`;

        return hasGuild && channel.guild.id !== currentGuild.id ? `${nameFormat} in ${channel.guild.name}` : nameFormat;
    },

    getEmbedData: embed => {
        return embed?.data ?? embed;
    },

    getBuiltEmbed: embed => {
        return embed instanceof EmbedBuilder ? embed.toJSON() : embed;
    },

    _getEmbedDescription: embedData => {
        const desc = embedData?.description;
        return desc instanceof EmbedDescription ? desc.toString() : desc;
    },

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

        const description = DiscordUtil._getEmbedDescription(embedData);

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

        if (!Util.empty(embedData.timestamp)) {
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

    getEmbedSize: (embed, options) => {
        options = ObjectUtil.guaranteeObject(options);

        let countType = options.count ?? CountTypes.chars,
            countAreas = options.areas ?? EmbedCountAreas.all,
            countURLs = options.urls ?? false;

        const embedData = DiscordUtil.getEmbedData(embed);

        if (embedData == null) {
            return 0;
        }

        const count = Util._countFunc(countType);

        let size = 0;

        if (countAreas === EmbedCountAreas.all) {
            countAreas = Array.from(EmbedCountAreas.valid);
        } else {
            countAreas = ArrayUtil.guaranteeArray(countAreas).map(area =>
                TypeTester.normalizeEnum(area, EmbedCountAreas, "count areas", UtilError)
            );
        }

        const hasContent = countAreas.includes(EmbedCountAreas.content),
            hasBody = countAreas.includes(EmbedCountAreas.body),
            hasDetails = countAreas.includes(EmbedCountAreas.details),
            hasFields = countAreas.includes(EmbedCountAreas.fields);

        if (hasContent || hasBody) {
            const description = DiscordUtil._getEmbedDescription(embedData);

            if (hasContent) {
                size += count(embedData.title);
            }

            size += count(description);
        }

        if (hasDetails) {
            size += count(embedData.author?.name);
            size += count(embedData.timestamp);
            size += count(embedData.footer?.text);

            if (countType === CountTypes.chars && countURLs) {
                size += count(embedData.url);
                size += count(embedData.thumbnail?.url);
                size += count(embedData.image?.url);

                size += count(embedData.author?.icon_url);
                size += count(embedData.author?.url);

                size += count(embedData.footer?.icon_url);
            }
        }

        if (!hasFields) {
            return size;
        }

        const fieldsSize = (embedData.fields ?? []).reduce((sum, field, i) => {
            const { name, value, inline } = field;

            if (countType === CountTypes.lines && i > 0 && inline) {
                return sum;
            }

            let nameSize = count(name),
                valueSize = count(value);

            if (countType === CountTypes.lines && name) {
                nameSize++;
            }

            return sum + nameSize + valueSize;
        }, 0);

        return size + fieldsSize;
    },

    embedLimits: {
        title: 256,
        description: 4096,
        author: 256,
        footer: 2048,
        fields: 25,
        fieldName: 256,
        fieldValue: 1024,
        total: 6000
    },

    getEmbedComponentsSize: (embed, options) => {
        options = ObjectUtil.guaranteeObject(options);

        let countType = options.count ?? CountTypes.chars,
            countAreas = options.areas ?? EmbedCountAreas.all,
            countURLs = options.urls ?? false;

        const embedData = DiscordUtil.getEmbedData(embed);

        if (embedData == null) {
            return {
                title: 0,
                description: 0,
                author: 0,
                footer: 0,
                timestamp: 0,
                fields: [],
                total: 0
            };
        }

        const count = Util._countFunc(countType);

        if (countAreas === EmbedCountAreas.all) {
            countAreas = Array.from(EmbedCountAreas.valid);
        } else {
            countAreas = ArrayUtil.guaranteeArray(countAreas).map(area =>
                TypeTester.normalizeEnum(area, EmbedCountAreas, "count areas", UtilError)
            );
        }

        const hasContent = countAreas.includes(EmbedCountAreas.content),
            hasBody = countAreas.includes(EmbedCountAreas.body),
            hasDetails = countAreas.includes(EmbedCountAreas.details),
            hasFields = countAreas.includes(EmbedCountAreas.fields);

        let title = 0,
            description = 0;

        if (hasContent || hasBody) {
            const descText = DiscordUtil._getEmbedDescription(embedData);

            if (hasContent) {
                title = count(embedData.title);
            }

            description = count(descText);
        }

        let author = 0,
            footer = 0,
            timestamp = 0;

        let urls = null;

        if (hasDetails) {
            author = count(embedData.author?.name);
            footer = count(embedData.footer?.text);
            timestamp = count(embedData.timestamp);

            if (countType === CountTypes.chars && countURLs) {
                urls = {
                    url: count(embedData.url),
                    thumbnail: count(embedData.thumbnail?.url),
                    image: count(embedData.image?.url),
                    authorIcon: count(embedData.author?.icon_url),
                    authorUrl: count(embedData.author?.url),
                    footerIcon: count(embedData.footer?.icon_url)
                };
            }
        }

        let fields = [],
            fieldsSize = 0;

        if (hasFields) {
            fields = (embedData.fields ?? []).map((field, i) => {
                const { name, value, inline } = field;

                let nameSize = count(name),
                    valueSize = count(value);

                if (countType === CountTypes.lines && name) {
                    nameSize++;
                }

                const total = countType === CountTypes.lines && i > 0 && inline ? 0 : nameSize + valueSize;

                return {
                    name: nameSize,
                    value: valueSize,
                    total
                };
            });

            fieldsSize = fields.reduce((sum, field) => sum + field.total, 0);
        }

        const urlSize = urls == null ? 0 : Object.values(urls).reduce((sum, val) => sum + val, 0);

        const total = title + description + author + footer + timestamp + urlSize + fieldsSize;

        const res = {
            title,
            description,
            author,
            footer,
            timestamp,
            fields,
            total
        };

        if (urls != null) {
            res.urls = urls;
        }

        return res;
    },

    embedComponentsOverSizeLimit: (embed, limits, options) => {
        if (!TypeTester.isObject(embed)) {
            return false;
        }

        options = ObjectUtil.guaranteeObject(options);

        limits = {
            ...DiscordUtil.embedLimits,
            ...ObjectUtil.guaranteeObject(limits)
        };

        const totalLimit = limits.total ?? limits.charLimit ?? DiscordUtil.embedLimits.total,
            lineLimit = limits.totalLines ?? limits.lineLimit ?? limits.lines ?? null;

        const components = DiscordUtil.getEmbedComponentsSize(embed, {
            ...options,
            count: CountTypes.chars
        });

        const embedData = DiscordUtil.getEmbedData(embed),
            rawFields = embedData?.fields ?? [];

        const oversized = {};

        if (typeof limits.fields === "number" && rawFields.length > limits.fields) {
            oversized.fieldsCount = [rawFields.length, limits.fields];
        }

        const oversizedFields = [];

        for (const [i, fieldSize] of components.fields.entries()) {
            const fieldViolations = {};

            if (typeof limits.fieldName === "number" && fieldSize.name > limits.fieldName) {
                fieldViolations.name = [fieldSize.name, limits.fieldName];
            }

            if (typeof limits.fieldValue === "number" && fieldSize.value > limits.fieldValue) {
                fieldViolations.value = [fieldSize.value, limits.fieldValue];
            }

            if (Object.keys(fieldViolations).length > 0) {
                oversizedFields.push({
                    index: i,
                    ...fieldViolations
                });
            }
        }

        if (oversizedFields.length > 0) {
            oversized.fields = oversizedFields;
        }

        if (typeof limits.title === "number" && components.title > limits.title) {
            oversized.title = [components.title, limits.title];
        }

        if (typeof limits.description === "number" && components.description > limits.description) {
            oversized.description = [components.description, limits.description];
        }

        if (typeof limits.author === "number" && components.author > limits.author) {
            oversized.author = [components.author, limits.author];
        }

        if (typeof limits.footer === "number" && components.footer > limits.footer) {
            oversized.footer = [components.footer, limits.footer];
        }

        if (typeof totalLimit === "number" && components.total > totalLimit) {
            oversized.total = [components.total, totalLimit];
        }

        if (typeof lineLimit === "number") {
            const lineComponents = DiscordUtil.getEmbedComponentsSize(embed, {
                ...options,
                count: CountTypes.lines
            });

            if (lineComponents.total > lineLimit) {
                oversized.totalLines = [lineComponents.total, lineLimit];
            }
        }

        return Object.keys(oversized).length < 1 ? false : oversized;
    },

    embedOverSizeLimit: (embed, charLimit, lineLimit, options) => {
        if (!TypeTester.isObject(embed)) {
            return false;
        }

        options = ObjectUtil.guaranteeObject(options);

        let overChars = null,
            overLines = null;

        if (typeof charLimit === "number") {
            const count = DiscordUtil.getEmbedSize(embed, {
                ...options,
                count: CountTypes.chars
            });

            if (count > charLimit) {
                overChars = count;
            }
        }

        if (typeof lineLimit === "number") {
            const count = DiscordUtil.getEmbedSize(embed, {
                ...options,
                count: CountTypes.lines
            });

            if (count > lineLimit) {
                overLines = count;
            }
        }

        if (overChars !== null || overLines !== null) {
            return [overChars, overLines];
        } else {
            return false;
        }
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
    markdownTrimString: (str, charLimit, lineLimit) => {
        const stack = [];

        let contentCount = 0,
            i = 0;

        let isEscaped = false;

        while (i < str.length && contentCount < charLimit) {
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
                        const hasContentAfter = !Util.empty(part.trim());

                        if (hasContentAfter) {
                            stack[stack.length - 1] === pattern ? stack.pop() : stack.push(pattern);
                        }

                        i += length;
                        mdFound = true;

                        break;
                    }
                }
            }

            if (!mdFound) {
                if (!isEscaped) {
                    contentCount++;
                }

                isEscaped = false;

                i++;
            }
        }

        const suffix = stack.reverse().join("");
        return Util.trimString(str, charLimit + 2 * suffix.length, lineLimit + 1) + suffix;
    },

    trimEmbed(embed, charLimit, lineLimit, options) {
        options = ObjectUtil.guaranteeObject(options);

        const embedData = { ...DiscordUtil.getEmbedData(embed) };

        const max = DiscordUtil.embedLimits,
            maxTotal = options.maxTotal ?? max.total;

        const tight = { tight: true };

        if (typeof embedData.title === "string" && embedData.title.length > max.title) {
            embedData.title = Util.trimString(embedData.title, max.title, null, tight);
        }

        if (typeof embedData.author?.name === "string" && embedData.author.name.length > max.author) {
            embedData.author = {
                ...embedData.author,
                name: Util.trimString(embedData.author.name, max.author, null, tight)
            };
        }

        if (typeof embedData.footer?.text === "string" && embedData.footer.text.length > max.footer) {
            embedData.footer = {
                ...embedData.footer,
                text: Util.trimString(embedData.footer.text, max.footer, null, tight)
            };
        }

        const fixedChars =
                Util.countChars(embedData.title) +
                Util.countChars(embedData.author?.name) +
                Util.countChars(embedData.footer?.text),
            totalLimit = typeof charLimit === "number" ? Math.min(charLimit, maxTotal) : maxTotal;

        if (Array.isArray(embedData.fields)) {
            embedData.fields = embedData.fields.slice(0, max.fields).map(field => {
                const name = Util.trimString(field.name, max.fieldName, null, tight),
                    value = Util.trimString(field.value, max.fieldValue, null, tight);

                return name === field.name && value === field.value ? field : { ...field, name, value };
            });

            const fieldsCharLimit = Util.clamp(totalLimit - fixedChars, 0);

            if (
                DiscordUtil.embedOverSizeLimit(embedData, fieldsCharLimit, lineLimit, {
                    areas: EmbedCountAreas.fields
                })
            ) {
                delete embedData.fields;
            }
        }

        const fieldsChars = (embedData.fields ?? []).reduce(
            (sum, field) => sum + Util.countChars(field.name) + Util.countChars(field.value),
            0
        );

        const otherChars = fixedChars + fieldsChars,
            descMaxChars = Math.min(max.description, Util.clamp(maxTotal - otherChars, 0)),
            descCharLimit = Math.min(max.description, Util.clamp(totalLimit - otherChars, 0));

        if (embedData.description instanceof EmbedDescription) {
            embedData.description = embedData.description.trim(descCharLimit, lineLimit, options);
        } else if (typeof embedData.description === "string") {
            const needsHardClamp = embedData.description.length > descMaxChars;

            let oversized = options.oversized;

            if (oversized === true || oversized == null) {
                oversized = Util.overSizeLimits(embedData.description, descCharLimit, lineLimit);
            }

            if (oversized) {
                embedData.description = Util.trimString(embedData.description, descCharLimit, lineLimit, {
                    ...options,
                    tight: options.tight ?? needsHardClamp,
                    oversized
                });
            }
        }

        if (typeof embedData.description === "string") {
            if (embedData.description.length > descMaxChars) {
                embedData.description = Util.trimString(embedData.description, descMaxChars, null, tight);
            }

            if (Util.empty(embedData.description)) {
                delete embedData.description;
            }
        }

        return embedData;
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
