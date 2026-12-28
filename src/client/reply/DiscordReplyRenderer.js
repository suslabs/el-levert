import { embedLength } from "discord.js";

import DiscordUpload from "./DiscordUpload.js";
import EmbedDescription from "./EmbedDescription.js";
import PreparedDiscordPart from "./PreparedDiscordPart.js";

import ReplyView from "../../structures/views/ReplyView.js";
import RawReplyView from "../../structures/views/RawReplyView.js";
import ControlRowComponent from "../../structures/components/ControlRowComponent.js";
import ComponentSession from "../../structures/interaction/ComponentSession.js";

import MessageLimitTypes from "./MessageLimitTypes.js";
import EmbedCountAreas from "../../util/EmbedCountAreas.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, size, TextFormats } from "../../structures/text/format.js";
import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import VMUtil from "../../util/vm/VMUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class DiscordReplyRenderer {
    static isEmptyPayload(data) {
        if (TypeTester.isObject(data)) {
            return Util.empty(data.content) && Object.keys(data).every(key => key === "content");
        }

        return Util.empty(data);
    }

    static shouldThrow(options) {
        const throwOnFailure = options.throwOnFailure ?? false;
        return options.session != null || throwOnFailure;
    }

    constructor(limits, useConfigLimits = false) {
        this.useConfigLimits = useConfigLimits;
        this.setLimits(limits);

        this._upload = new DiscordUpload();
    }

    render(data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const view = DiscordReplyRenderer._asView(data),
            { payload, source } = this._assemble(view);

        DiscordReplyRenderer._validateControls(payload.components, options.session);

        const out = this._applyLimits(payload, source, options);

        if (typeof out.pings !== "undefined") {
            out.allowedMentions = getClient().getAllowedMentions(out.pings);
            delete out.pings;
        }

        if (Array.isArray(out.attachments)) {
            out.attachments = out.attachments.slice();
        }

        return ReplyView.applyClear(out, options);
    }

    prepare(data, options) {
        const payload = this.render(data, options);

        if (Util.empty(payload.files)) {
            return payload;
        }

        options = ObjectUtil.guaranteeObject(options);

        return Util.maybeAsyncThen(
            () => this._upload.prepare(payload.files, this._maxFileSize, options.signal),
            ({ files, size }) => {
                if (files !== null) {
                    payload.files = files;
                    return payload;
                }

                const content = DiscordReplyRenderer._formatFileSizeOversized(size, this._maxFileSize),
                    warning = DiscordReplyRenderer._limitWarning(content, options);

                return ReplyView.applyClear(warning, options);
            }
        );
    }

    inspectEmbeds(data, useConfig = true) {
        const parts = DiscordReplyRenderer._asView(data).parts.map(part => {
            if (part instanceof PreparedDiscordPart) {
                return part;
            }

            const { payload, source } = DiscordReplyRenderer._resolvePart(part);
            return new PreparedDiscordPart(payload, source);
        });

        const view = new ReplyView(parts);

        const payload = this._assemble(view).payload;

        if (Util.empty(payload.embeds)) {
            return { view, payload, oversized: false };
        }

        const [, error] = this._applyEmbedLimits(
            payload.embeds,
            null,
            this.getLimits(useConfig),
            MessageLimitTypes.error,
            0
        );

        return { view, payload, oversized: error !== null };
    }

    setLimits(limits) {
        limits = ObjectUtil.guaranteeObject(limits);

        this._outCharLimit = limits.outCharLimit ?? this._outCharLimit;
        this._outLineLimit = limits.outLineLimit ?? this._outLineLimit;

        this._embedCharLimit = limits.embedCharLimit ?? this._embedCharLimit;
        this._embedLineLimit = limits.embedLineLimit ?? this._embedLineLimit;

        this._maxFileSize = limits.maxFileSize ?? this._maxFileSize;
    }

    getLimits(useConfig = true) {
        const outChar = useConfig ? this._outCharLimit : DiscordUtil.msgCharLimit,
            outLine = useConfig ? this._outLineLimit : null;

        const embedChar = useConfig ? this._embedCharLimit : DiscordUtil.embedCharLimit,
            embedLine = useConfig ? this._embedLineLimit : null;

        const limits = {
            out: [outChar, outLine],
            embed: [embedChar, embedLine],
            upload: this._maxFileSize
        };

        return limits;
    }

    static _embedOversizedRules = [
        {
            key: "fieldsCount",
            message: "has too many fields."
        },
        {
            key: "fields",
            resolve: fields => {
                const field = Util.first(fields);

                if (field.value != null) {
                    return [`field ${field.index + 1} value is too long.`, field.value];
                } else if (field.name != null) {
                    return [`field ${field.index + 1} name is too long.`, field.name];
                }

                return null;
            }
        },
        {
            key: "title",
            message: "title is too long."
        },
        {
            key: "description",
            message: "description is too long."
        },
        {
            key: "author",
            message: "author name is too long."
        },
        {
            key: "footer",
            message: "footer text is too long."
        },
        {
            key: "totalLines",
            message: "has too many newlines."
        },
        {
            key: "total",
            message: "is too long."
        }
    ];

    static _embedText(text, mode = TextFormats.discord) {
        return DiscordUtil.escapeMassMentions(FormattedText.materialize(text, mode));
    }

    static _normalizeEmbed(raw) {
        const embed = { ...DiscordUtil.getEmbedData(raw) };

        if (typeof embed.title !== "undefined") {
            embed.title = DiscordReplyRenderer._embedText(embed.title);
        }

        if (typeof embed.description !== "undefined") {
            const rawDesc = embed.description;

            if (rawDesc instanceof EmbedDescription) {
                const desc = rawDesc.normalize(text => DiscordReplyRenderer._embedText(text));

                if (Util.empty(desc.toString())) {
                    delete embed.description;
                } else {
                    embed.description = desc;
                }
            } else {
                const description = DiscordReplyRenderer._embedText(rawDesc);

                if (rawDesc instanceof FormattedText && Util.empty(description)) {
                    delete embed.description;
                } else {
                    embed.description = description;
                }
            }
        }

        if (embed.footer != null) {
            embed.footer = {
                ...embed.footer,
                text: DiscordReplyRenderer._embedText(embed.footer.text, TextFormats.plain)
            };
        }

        if (embed.author != null) {
            embed.author = {
                ...embed.author,
                name: DiscordReplyRenderer._embedText(embed.author.name, TextFormats.plain)
            };
        }

        if (Array.isArray(embed.fields)) {
            embed.fields = embed.fields.map(field => ({
                ...field,
                name: DiscordReplyRenderer._embedText(field.name),
                value: DiscordReplyRenderer._embedText(field.value)
            }));
        }

        return embed;
    }

    static _asView(data) {
        return data instanceof ReplyView ? data : new RawReplyView(data);
    }

    static _normalizePart(payload) {
        const { content, embeds } = payload;

        if (embeds == null && !(content instanceof FormattedText)) {
            return payload;
        }

        const out = { ...payload };

        if (content instanceof FormattedText) {
            out.content = content.render(true);
        }

        if (embeds != null) {
            out.embeds = ArrayUtil.compact(embeds).map(DiscordReplyRenderer._normalizeEmbed);
        }

        return out;
    }

    static _resolvePart(part) {
        const raw = part.render();

        if (part instanceof PreparedDiscordPart) {
            return { payload: raw, source: part.source };
        }

        const payload = DiscordReplyRenderer._normalizePart(raw),
            source = raw.content instanceof FormattedText ? raw.content : null;

        return { payload, source };
    }

    static _plainContent(source) {
        if (Array.isArray(source)) {
            return source
                .map(part => FormattedText.materialize(part, false))
                .filter(part => typeof part !== "string" || !Util.empty(part))
                .join("\n");
        }

        return source.render(false);
    }

    static _resolveEmbedOversized(embedOversized) {
        for (const rule of DiscordReplyRenderer._embedOversizedRules) {
            const data = embedOversized[rule.key];

            if (Util.empty(data)) {
                continue;
            }

            if (typeof rule.resolve === "function") {
                const res = rule.resolve(data);

                if (res !== null) {
                    return res;
                }
            } else {
                return [rule.message, data];
            }
        }

        return ["is too long.", null];
    }

    static _formatContentOversized(contentOversized, limits) {
        const [chars, lines] = contentOversized;

        if (chars !== null) {
            return fmt(true)`${configEmoji("warn")} Content is too long. (${chars} / ${limits[0]})`;
        } else if (lines !== null) {
            return fmt(true)`${configEmoji("warn")} Content has too many newlines. (${lines} / ${limits[1]})`;
        }

        return fmt(true)`${configEmoji("warn")} Content is too long.`;
    }

    static _formatEmbedOversized(embedOversized, n = "") {
        if (!TypeTester.isObject(embedOversized)) {
            return null;
        }

        const [message, stats] = DiscordReplyRenderer._resolveEmbedOversized(embedOversized);

        if (stats !== null) {
            const [count, limit] = stats;
            return fmt(true)`${configEmoji("warn")} Embed${n} ${message} (${count} / ${limit})`;
        } else {
            return fmt(true)`${configEmoji("warn")} Embed${n} ${message}`;
        }
    }

    static _formatFileSizeOversized(bytes, limit) {
        const limitText = size(limit, { short: true }),
            sizeText = size(bytes, { short: true });

        const warning = fmt`${configEmoji("warn")} Cannot send response over ${bold(limitText)}. (${sizeText} / ${limitText})`;
        return warning.render(true);
    }

    static _formatFileCountOversized() {
        return fmt(true)`${configEmoji("warn")} A message can attach at most ${DiscordUtil.msgFileLimit} files.`;
    }

    static _limitWarning(content, options) {
        if (DiscordReplyRenderer.shouldThrow(options)) {
            throw new HandlerError(content);
        }

        return { content };
    }

    static _validateControls(rows, session) {
        if (!Array.isArray(rows)) {
            return;
        } else if (rows.length > ControlRowComponent.maxRows) {
            throw new HandlerError("A message has too many control rows");
        }

        const ids = new Set();

        for (const row of rows) {
            if (!Array.isArray(row.components)) {
                continue;
            }

            for (const button of row.components) {
                const id = button.data?.custom_id ?? button.custom_id;

                if (id != null) {
                    if (ids.has(id)) {
                        throw new HandlerError("A component ID appears more than once", id);
                    } else if (session != null && ComponentSession.parseCustomId(id)?.sessionId !== session.id) {
                        throw new HandlerError("A component route must belong to its view session", id);
                    }

                    ids.add(id);
                }
            }
        }
    }

    _assemble(view) {
        if (Util.single(view.parts)) {
            return DiscordReplyRenderer._resolvePart(Util.first(view.parts));
        }

        const out = {};

        let source = null;

        for (const part of view.parts) {
            const { payload, source: fragment } = DiscordReplyRenderer._resolvePart(part),
                { content, embeds, files, components, ...rest } = payload;

            Object.assign(out, rest);

            if (source === null && fragment !== null) {
                source = Util.empty(out.content) ? [] : [out.content];
            }

            if (typeof content !== "undefined") {
                if (source !== null && (fragment !== null || !Util.empty(content))) {
                    source.push(fragment ?? content);
                }

                if (Util.empty(out.content)) {
                    out.content = content;
                } else if (!Util.empty(content)) {
                    out.content = `${out.content}\n${content}`;
                }
            }

            for (const [field, values] of Object.entries({ embeds, files, components })) {
                if (values != null) {
                    (out[field] ??= []).push(...ArrayUtil.guaranteeArray(values));
                }
            }
        }

        return { payload: out, source };
    }

    _attachOverflowFile(out, data, name, filesSize) {
        const files = out.files ?? [];

        if (files.length >= DiscordUtil.msgFileLimit) {
            return [filesSize, DiscordReplyRenderer._formatFileCountOversized()];
        }

        const overflow = DiscordUtil.getFileAttach(data, name).files,
            size = filesSize + DiscordUpload.sizeOf(overflow);

        if (this._maxFileSize > 0 && size > this._maxFileSize) {
            return [filesSize, DiscordReplyRenderer._formatFileSizeOversized(size, this._maxFileSize)];
        }

        out.files = [...files, ...overflow];

        return [size, null];
    }

    _applyContentLimits(content, out, limits, limitType, filesSize, source) {
        if (limitType === MessageLimitTypes.none) {
            return [DiscordUtil.escapeMassMentions(content), null, filesSize];
        }

        const raw = content;

        let oversized = Util.overSizeLimits(content, ...limits.out);

        if (!oversized) {
            content = DiscordUtil.escapeMassMentions(content);

            if (content === raw) {
                return [content, null, filesSize];
            }

            oversized = Util.overSizeLimits(content, ...limits.out);

            if (!oversized) {
                return [content, null, filesSize];
            }
        }

        switch (limitType) {
            case MessageLimitTypes.default:
            case MessageLimitTypes.file: {
                const text = source === null ? raw : DiscordReplyRenderer._plainContent(source),
                    [newSize, err] = this._attachOverflowFile(out, text, "message.txt", filesSize);

                return [null, err, newSize];
            }

            case MessageLimitTypes.error:
                return [null, DiscordReplyRenderer._formatContentOversized(oversized, limits.out), filesSize];

            case MessageLimitTypes.trim: {
                let trimmed = Util.trimString(content, ...limits.out, {
                    tight: true,
                    oversized
                });

                if (content === raw) {
                    trimmed = DiscordUtil.escapeMassMentions(trimmed);

                    const charLimit = limits.out[0] ?? DiscordUtil.msgCharLimit;

                    if (trimmed.length > charLimit) {
                        trimmed = Util.trimString(trimmed, charLimit, null, { tight: true });
                    }
                }

                return [trimmed, null, filesSize];
            }
        }

        return [content, null, filesSize];
    }

    _applyEmbedLimits(embeds, out, limits, limitType, filesSize) {
        const useTrim = limitType === MessageLimitTypes.trim;

        const newEmbeds = [];

        let total = 0;

        for (const [i, embed] of embeds.entries()) {
            const n = Util.single(embeds) ? "" : ` ${i + 1}`;

            const maxTotal = DiscordUtil.embedLimits.total - total;

            let prepared;

            let oversized;

            if (useTrim) {
                prepared = DiscordUtil.trimEmbed(embed, ...limits.embed, { maxTotal, tight: true });
                oversized = false;
            } else {
                prepared =
                    embed.description instanceof EmbedDescription
                        ? { ...embed, description: embed.description.toString() }
                        : embed;

                oversized = DiscordUtil.embedComponentsOverSizeLimit(
                    prepared,
                    {
                        total: limits.embed[0],
                        totalLines: limits.embed[1]
                    },
                    {
                        areas: EmbedCountAreas.all
                    }
                );
            }

            const nextTotal = total + embedLength(prepared),
                overCount = newEmbeds.length >= DiscordUtil.msgEmbedLimit,
                overTotal = nextTotal > DiscordUtil.embedLimits.total;

            if (!oversized && !overCount && !overTotal) {
                newEmbeds.push(prepared);
                total = nextTotal;
            } else if (limitType === MessageLimitTypes.file) {
                const dump = DiscordUtil.stringifyEmbed(prepared),
                    [newSize, err] = this._attachOverflowFile(out, dump, `embed${n}.txt`, filesSize);

                if (err !== null) {
                    return [null, err, filesSize];
                }

                filesSize = newSize;
            } else if (!useTrim) {
                let content;

                if (overCount) {
                    content = fmt(
                        true
                    )`${configEmoji("warn")} A message can contain at most ${DiscordUtil.msgEmbedLimit} embeds.`;
                } else if (overTotal) {
                    content = fmt(
                        true
                    )`${configEmoji("warn")} Embeds are too long together. (${nextTotal} / ${DiscordUtil.embedLimits.total})`;
                } else {
                    content = DiscordReplyRenderer._formatEmbedOversized(oversized, n);
                }

                return [null, content, filesSize];
            }
        }

        return [newEmbeds, null, filesSize];
    }

    _applyLimits(data, source, options) {
        const limitType = options.limitType ?? MessageLimitTypes.default,
            useConfig = options.useConfigLimits ?? this.useConfigLimits,
            defaultContent = options.defaultContent ?? null;

        const { content: rawContent, embeds, ...out } = data,
            formatted = source === null ? VMUtil.formatOutput(rawContent)?.trim() : rawContent,
            content = formatted ?? defaultContent;

        if (out.files != null) {
            out.files = ArrayUtil.guaranteeArray(out.files);

            if (out.files.length > DiscordUtil.msgFileLimit) {
                const warning = DiscordReplyRenderer._formatFileCountOversized();
                return DiscordReplyRenderer._limitWarning(warning, options);
            }
        }

        const filesSize = DiscordUpload.sizeOf(out.files);

        if (this._maxFileSize > 0 && filesSize > this._maxFileSize) {
            const warning = DiscordReplyRenderer._formatFileSizeOversized(filesSize, this._maxFileSize);
            return DiscordReplyRenderer._limitWarning(warning, options);
        }

        const limits =
            limitType === MessageLimitTypes.none
                ? { embed: [DiscordUtil.embedLimits.total, null] }
                : this.getLimits(useConfig);

        const [contentRes, contentErr, newFilesSize] = this._applyContentLimits(
            content,
            out,
            limits,
            limitType,
            filesSize,
            source
        );

        if (contentErr !== null) {
            return DiscordReplyRenderer._limitWarning(contentErr, options);
        } else if (contentRes !== null || rawContent === null) {
            out.content = contentRes;
        }

        if (Util.empty(embeds)) {
            if (embeds != null) {
                out.embeds = embeds;
            }

            return out;
        }

        const [embedsRes, embedsErr] = this._applyEmbedLimits(embeds, out, limits, limitType, newFilesSize);

        if (embedsErr !== null) {
            return DiscordReplyRenderer._limitWarning(embedsErr, options);
        }

        out.embeds = embedsRes;
        return out;
    }
}

export default DiscordReplyRenderer;
