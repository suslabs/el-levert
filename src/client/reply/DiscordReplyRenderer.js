import DiscordUpload from "./DiscordUpload.js";
import EmbedDescription from "./EmbedDescription.js";
import PreparedDiscordPart from "./PreparedDiscordPart.js";
import LimitConfig from "./limits/LimitConfig.js";
import FileLimiter from "./limits/FileLimiter.js";
import EmbedLimiter from "./limits/EmbedLimiter.js";
import MessageLimiter from "./limits/MessageLimiter.js";

import ReplyView from "../../structures/views/ReplyView.js";
import RawReplyView from "../../structures/views/RawReplyView.js";
import ControlRowComponent from "../../structures/components/ControlRowComponent.js";
import ComponentSession from "../../structures/interaction/ComponentSession.js";

import MessageLimitTypes from "./MessageLimitTypes.js";

import { getClient } from "../../LevertClient.js";

import { TextFormats } from "../../structures/text/format.js";
import FormattedText from "../../structures/text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class DiscordReplyRenderer {
    static isEmptyPayload(data) {
        if (TypeTester.isObject(data)) {
            return Util.empty(data.content) && Object.keys(data).every(key => key === "content");
        }

        return Util.empty(data);
    }

    constructor(limits, useConfigLimits = false) {
        this.useConfigLimits = useConfigLimits;

        this._limits = new LimitConfig(limits);
    }

    render(data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const view = DiscordReplyRenderer._asView(data),
            { payload, source } = this._assemble(view);

        DiscordReplyRenderer._validateControls(payload.components, options.session);

        const limitType = options.limitType ?? MessageLimitTypes.default,
            useConfig = options.useConfigLimits ?? this.useConfigLimits;

        const limits = this._limits.resolve(useConfig, limitType),
            out = MessageLimiter.apply(payload, limits, { ...options, limitType, source });

        if (typeof out.pings !== "undefined") {
            out.allowedMentions = getClient().getAllowedMentions(out.pings);
            delete out.pings;
        }

        if (out.attachments != null) {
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
            () => DiscordUpload.prepare(payload.files, this._limits.maxFileSize, options.signal),
            ({ files, size }) => {
                if (files !== null) {
                    payload.files = files;
                    return payload;
                }

                const content = FileLimiter.formatSizeOversized(size, this._limits.maxFileSize),
                    warning = MessageLimiter.limitWarning(content, options);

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

        const view = new ReplyView(parts),
            payload = this._assemble(view).payload;

        const embedLimits = this._limits.resolve(useConfig, MessageLimitTypes.error).embed,
            oversized = EmbedLimiter.inspect(payload.embeds, embedLimits);

        return { view, payload, oversized };
    }

    setLimits(limits) {
        this._limits.update(limits);
    }

    getLimits(useConfig = true) {
        return this._limits.resolve(useConfig);
    }

    static _embedText(text, mode = TextFormats.discord) {
        return DiscordUtil.escapeMassMentions(FormattedText.materialize(text, mode));
    }

    static _normalizeEmbed(raw) {
        const embed = { ...DiscordUtil.getEmbedData(raw) };

        if (embed.title != null) {
            embed.title = DiscordReplyRenderer._embedText(embed.title);
        }

        if (embed.description != null) {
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

        if (embed.footer?.text != null) {
            embed.footer = {
                ...embed.footer,
                text: DiscordReplyRenderer._embedText(embed.footer.text, TextFormats.plain)
            };
        }

        if (embed.author?.name != null) {
            embed.author = {
                ...embed.author,
                name: DiscordReplyRenderer._embedText(embed.author.name, TextFormats.plain)
            };
        }

        if (embed.fields != null) {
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

    static _validateControls(rows, session) {
        if (Util.empty(rows)) {
            return;
        } else if (rows.length > ControlRowComponent.maxRows) {
            throw new HandlerError("A message has too many control rows");
        }

        const ids = new Set();

        for (const row of rows) {
            if (Util.empty(row.components)) {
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
}

export default DiscordReplyRenderer;
