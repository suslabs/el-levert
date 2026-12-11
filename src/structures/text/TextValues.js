import { TimestampStyles } from "discord.js";

import { getEmoji } from "../../client/clientInstance.js";

import TextOperation from "./TextOperation.js";
import TextKinds from "./TextKinds.js";

import Util from "../../util/Util.js";
import DateUtil from "../../util/date/DateUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextScalar, TextValue } from "./FormattedText.js" */
/** @typedef {{unit?: string, short?: boolean, largestOnly?: boolean, largestN?: number, digits?: number, whitelist?: string[], blacklist?: string[]}} UnitOptions */

class TextValues {
    /** @param {TextScalar} value */
    static literal(value) {
        return TextOperation.scalar(value);
    }

    static emitLiteral(text, out) {
        out.literal(text);
    }

    /** @param {TextValue} value */
    static inlineContent(value) {
        return this.inline(value);
    }

    /** @param {TextValue} value */
    static content(value) {
        return this.normalize(value);
    }

    static emitContent(value, out) {
        out.value(value);
    }

    static language(language) {
        if (typeof language === "undefined") {
            return language;
        } else if (typeof language !== "string" || !TextValues._languageRegex.test(language)) {
            throw new UtilError("Invalid code-block language", language);
        }

        return language;
    }

    /**
     * @param {TextScalar} value
     * @param {string} [language]
     */
    static codeBlock(value, language) {
        return { value: TextOperation.scalar(value), language: TextValues.language(language) };
    }

    static emitCodeBlock(data, out) {
        out.literal(data.value);
    }

    /**
     * @param {number} value
     * @param {number} [digits]
     */
    static number(value, digits) {
        if (typeof value !== "number") {
            throw new UtilError("Number formatting requires a number", value);
        }

        return Util.formatNumber(value, digits);
    }

    /**
     * @param {number|bigint} bytes
     * @param {UnitOptions} [options]
     */
    static size(bytes, options) {
        options = ObjectUtil.guaranteeObject(options);
        return Util.formatSize(bytes, { ...options, format: true });
    }

    /**
     * @param {number} ms
     * @param {UnitOptions} [options]
     */
    static duration(ms, options) {
        options = ObjectUtil.guaranteeObject(options);
        return Util.duration(ms, { ...options, format: true });
    }

    /** @param {number} ms */
    static shortDuration(ms) {
        return Util.shortDuration(ms);
    }

    /** @param {number|Date} value */
    static date(value) {
        return DateUtil.formatDate(TextValues._dateMs(value));
    }

    /**
     * @param {number|Date} value
     * @param {import("discord.js").TimestampStylesString} [style]
     */
    static timestamp(value, style) {
        if (typeof style !== "undefined" && !TextValues._timestampStyles.has(style)) {
            throw new UtilError("Invalid timestamp style", style);
        }

        return { ms: TextValues._dateMs(value), style };
    }

    static emitTimestamp(data, out) {
        out.literal(DateUtil.formatDate(data.ms));
    }

    /**
     * @param {TextValue} label
     * @param {string} url
     */
    static link(label, url) {
        return { label: this.inline(label), url: TextValues._url(url) };
    }

    static emitLink(data, out) {
        out.singleLine(data.label);

        if (data.label !== data.url) {
            out.literal(` (${data.url})`);
        }
    }

    /**
     * @param {string} value
     * @param {{preview?: boolean}} [options]
     */
    static url(value, options) {
        options = ObjectUtil.guaranteeObject(options);

        const preview = options.preview ?? true;

        if (typeof preview !== "boolean") {
            throw new UtilError("Link preview option must be boolean", preview);
        }

        return { url: TextValues._url(value), preview };
    }

    static emitUrl(data, out) {
        out.literal(data.url);
    }

    /**
     * @param {string} id
     * @param {TextValue} [label]
     */
    static userMention(id, label) {
        return TextValues._mention(this, id, label, "@");
    }

    /**
     * @param {string} id
     * @param {TextValue} [label]
     */
    static roleMention(id, label) {
        return TextValues._mention(this, id, label, "@");
    }

    /**
     * @param {string} id
     * @param {TextValue} [label]
     */
    static channelMention(id, label) {
        return TextValues._mention(this, id, label, "#");
    }

    static emitMention(data, out) {
        out.value(data.label);
    }

    /**
     * @param {string} name
     * @param {string} id
     */
    static commandMention(name, id) {
        if (typeof name !== "string" || !TextValues._commandNameRegex.test(name)) {
            throw new UtilError("Invalid command mention name", name);
        }

        return { name, id: TextValues._snowflake(id) };
    }

    static emitCommand(data, out) {
        out.literal(`/${data.name}`);
    }

    /**
     * @param {string} value
     * @param {string} [id]
     * @param {{animated?: boolean}} [options]
     */
    static emoji(value, id, options) {
        if (typeof value !== "string") {
            throw new UtilError("Emoji must be a string", value);
        } else if (typeof id === "undefined") {
            return TextValues._parseEmoji(value);
        }

        options = ObjectUtil.guaranteeObject(options);

        const animated = options.animated ?? false;

        if (!TextValues._emojiNameRegex.test(value)) {
            throw new UtilError("Invalid custom emoji name", value);
        } else if (typeof animated !== "boolean") {
            throw new UtilError("Invalid custom emoji animation option", animated);
        }

        return { name: value, id: TextValues._snowflake(id), animated };
    }

    /** @param {string} name */
    static configEmoji(name) {
        return TextValues.emoji(getEmoji(name));
    }

    static emitEmoji(data, out) {
        out.literal(data.text ?? `:${data.name}:`);
    }

    /**
     * @param {string} mode
     * @param {string} markup
     * @param {TextValue} fallback
     * @param {{kind?: "inline"|"block"}} [options]
     */
    static rich(mode, markup, fallback, options) {
        options = ObjectUtil.guaranteeObject(options);

        const kind = options.kind ?? TextKinds.block;

        if (!Util.nonemptyString(mode) || typeof markup !== "string") {
            throw new UtilError("Rich text requires a format name and markup string", mode);
        } else if (kind !== TextKinds.inline && kind !== TextKinds.block) {
            throw new UtilError("Invalid rich text kind", kind);
        }

        fallback = kind === TextKinds.inline ? this.inline(fallback) : this.normalize(fallback);
        return { mode, markup, fallback, kind };
    }

    static emitRich(data, out) {
        if (out.mode === data.mode) {
            out.syntax(data.markup);
        } else {
            out.value(data.fallback);
        }
    }

    static _timestampStyles = new Set(Object.values(TimestampStyles));
    static _languageRegex = /^[\w#+.-]+$/;
    static _commandNameRegex = /^[\p{L}\p{N}_-]{1,32}(?: [\p{L}\p{N}_-]{1,32}){0,2}$/u;
    static _emojiNameRegex = /^\w{2,32}$/;
    static _customEmojiRegex = /^<(a?):(\w+):(\d+)>$/;
    static _urlSpaceRegex = /[\s\p{Cc}]/u;
    static _snowflakeRegex = /^[1-9]\d{0,19}$/;

    static _parseEmoji(value) {
        const match = TextValues._customEmojiRegex.exec(value);

        if (match !== null) {
            const [, flag, name, id] = match;

            if (TextValues._emojiNameRegex.test(name) && TextValues._snowflakeRegex.test(id)) {
                return { name, id, animated: flag === "a" };
            }
        }

        return { text: value };
    }

    static _dateMs(value) {
        const ms = value instanceof Date ? value.getTime() : value;

        if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) {
            throw new UtilError("Invalid text date", value);
        }

        return ms;
    }

    static _url(value) {
        if (typeof value !== "string" || TextValues._urlSpaceRegex.test(value)) {
            throw new UtilError("Invalid text URL", value);
        }

        let parsed;

        try {
            parsed = new URL(value);
        } catch {
            throw new UtilError("Invalid text URL", value);
        }

        if (!["https:", "http:"].includes(parsed.protocol)) {
            throw new UtilError("Text links require an HTTP(S) URL", value);
        }

        return parsed.href;
    }

    static _snowflake(id) {
        if (typeof id !== "string" || !TextValues._snowflakeRegex.test(id)) {
            throw new UtilError("Invalid Discord identifier", id);
        }

        return id;
    }

    static _mention(formatter, id, label, prefix) {
        id = TextValues._snowflake(id);
        label = typeof label === "undefined" ? prefix + id : formatter.inline(label);

        return { id, label };
    }
}

export default TextValues;
