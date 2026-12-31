import TextOperation from "./TextOperation.js";
import { textFormatKey } from "./TextFormats.js";

import WebProtocols from "../../util/misc/WebProtocols.js";

import Util from "../../util/Util.js";
import DateUtil from "../../util/date/DateUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextScalar, TextValue } from "./FormattedText.js" */
/** @import TextFormatter from "./TextFormatter.js" */
/** @typedef {{unit?: string, short?: boolean, largestOnly?: boolean, largestN?: number, digits?: number, whitelist?: string[], blacklist?: string[]}} UnitOptions */

class TextValues {
    /** @param {TextScalar} value */
    static literal(value) {
        return TextOperation.scalar(value);
    }

    static emitLiteral(text, out) {
        out.literal(text);
    }

    /**
     * @param {TextFormatter} formatter
     * @param {TextValue} value
     */
    static inlineContent(formatter, value) {
        return formatter.inline(value);
    }

    /**
     * @param {TextFormatter} formatter
     * @param {TextValue} value
     */
    static content(formatter, value) {
        return formatter.normalize(value);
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
        return DateUtil.formatDate(TextValues.dateMs(value));
    }

    static dateMs(value) {
        const ms = value instanceof Date ? value.getTime() : value;

        if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) {
            throw new UtilError("Invalid text date", value);
        }

        return ms;
    }

    /**
     * @param {TextFormatter} formatter
     * @param {TextValue} label
     * @param {string} url
     */
    static link(formatter, label, url) {
        return { label: formatter.inline(label), url: TextValues._url(url) };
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
     * @param {TextFormatter} formatter
     * @param {string} mode
     * @param {string} markup
     * @param {{fallback?: TextValue}} [options]
     */
    static rich(formatter, mode, markup, options) {
        return TextValues._markup(formatter, mode, markup, options, true);
    }

    /**
     * @param {TextFormatter} formatter
     * @param {string} mode
     * @param {string} markup
     * @param {{fallback?: TextValue}} [options]
     */
    static richBlock(formatter, mode, markup, options) {
        return TextValues._markup(formatter, mode, markup, options, false);
    }

    /** @param {string} text */
    static verbatim(text) {
        if (typeof text !== "string") {
            throw new UtilError("Verbatim text requires a string", text);
        }

        return { markup: text, target: null };
    }

    static emitMarkup(data, out) {
        if (data.target === null || out.formatKey === data.target) {
            out.syntax(data.markup);
        } else {
            out.value(data.fallback);
        }
    }

    static _languageRegex = /^[\w#+.-]+$/;
    static _urlSpaceRegex = /[\s\p{Cc}]/u;

    static _markup(formatter, mode, markup, options, inline) {
        options = ObjectUtil.guaranteeObject(options);

        const target = textFormatKey(mode);

        if (typeof markup !== "string" || target === null) {
            throw new UtilError("Rich text requires a format name and markup string", mode);
        }

        const value = options.fallback ?? markup,
            fallback = inline ? formatter.inline(value) : formatter.normalize(value);

        return { markup, target, fallback };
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

        if (!WebProtocols.has(parsed.protocol)) {
            throw new UtilError("Text links require an HTTP(S) URL", value);
        }

        return parsed.href;
    }
}

export default TextValues;
