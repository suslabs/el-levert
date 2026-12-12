import FormattedText from "./FormattedText.js";
import { normalizeTextFormat, textVariantDefault } from "./TextFormats.js";
import TextKinds from "./TextKinds.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextValue } from "./FormattedText.js" */
/** @import TextFormatter from "./TextFormatter.js" */

class TextSequence {
    /**
     * @param {TextFormatter} formatter
     * @param {Iterable<TextValue>} parts
     * @param {TextValue} [separator]
     */
    static normalize(formatter, parts, separator = "") {
        if (typeof parts === "string" || typeof parts?.[Symbol.iterator] !== "function") {
            throw new UtilError("Text parts must be a sequence");
        }

        separator = formatter.inline(separator);

        const values = [];
        let kind = TextKinds.inline;

        for (const part of parts) {
            const value = formatter.normalize(part);

            if (value instanceof FormattedText) {
                switch (value.kind) {
                    case TextKinds.item:
                        throw new UtilError("List item must be placed inside a list");
                    case TextKinds.block:
                        kind = TextKinds.block;
                        break;
                }
            }

            values.push(value);
        }

        return { values, separator, kind };
    }

    static kind(data) {
        return data.kind;
    }

    static emit(data, out) {
        const { values, separator } = data;

        const hasSeparator = typeof separator !== "string" || !Util.empty(separator);

        for (let i = 0; i < values.length; i++) {
            if (i > 0 && hasSeparator) {
                out.value(separator);
            }

            out.value(values[i]);
        }
    }

    /**
     * @param {TextFormatter} formatter
     * @param {Iterable<TextValue>} parts
     */
    static paragraphs(formatter, parts) {
        const data = TextSequence.normalize(formatter, parts);
        return data.values.filter(value => typeof value !== "string" || !Util.empty(value.trim()));
    }

    static emitParagraphs(values, out) {
        for (const value of values) {
            out.value(value);
            out.line(2);
        }
    }

    /**
     * @param {TextFormatter} formatter
     * @param {Record<string, TextValue>} variants
     * @param {TextValue} [defaultValue]
     */
    static variant(formatter, variants, defaultValue) {
        if (!TypeTester.isPlainObject(variants)) {
            throw new UtilError("Text variant requires a format map");
        }

        const values = new Map();
        let kind = TextKinds.inline;

        for (const [mode, input] of Object.entries(variants)) {
            const name = normalizeTextFormat(mode);

            if (name === null || values.has(name)) {
                throw new UtilError("Duplicate or invalid text variant format name", mode);
            }

            if (name === textVariantDefault) {
                values.set(name, input);
                continue;
            }

            const value = formatter.normalize(input);
            values.set(name, value);

            if (TextSequence._kindOf(value) === TextKinds.block) {
                kind = TextKinds.block;
            }
        }

        if (typeof defaultValue === "undefined") {
            defaultValue = values.has(textVariantDefault) ? values.get(textVariantDefault) : "";
        }

        values.delete(textVariantDefault);
        defaultValue = formatter.normalize(defaultValue);

        if (TextSequence._kindOf(defaultValue) === TextKinds.block) {
            kind = TextKinds.block;
        }

        return { values, defaultValue, kind };
    }

    static emitVariant(data, out) {
        out.value(data.values.get(out.formatKey) ?? data.defaultValue);
    }

    static _kindOf(value) {
        if (!(value instanceof FormattedText)) {
            return TextKinds.inline;
        }

        switch (value.kind) {
            case TextKinds.item:
                throw new UtilError("List item cannot be a text projection");
            default:
                return value.kind;
        }
    }
}

export default TextSequence;
