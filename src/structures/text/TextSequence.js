import FormattedText from "./FormattedText.js";
import TextKinds from "./TextKinds.js";

import Util from "../../util/Util.js";
import TypeTester from "../../util/TypeTester.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextValue } from "./FormattedText.js" */

class TextSequence {
    /**
     * @param {Iterable<TextValue>} parts
     * @param {TextValue} [separator]
     */
    static normalize(parts, separator = "") {
        if (typeof parts === "string" || typeof parts?.[Symbol.iterator] !== "function") {
            throw new UtilError("Text parts must be a sequence");
        }

        separator = this.inline(separator);

        const values = [];
        let kind = TextKinds.inline;

        for (const part of parts) {
            const value = this.normalize(part);

            if (value instanceof FormattedText) {
                if (value.kind === TextKinds.item) {
                    throw new UtilError("List item must be placed inside a list");
                } else if (value.kind === TextKinds.block) {
                    kind = TextKinds.block;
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

    /** @param {Iterable<TextValue>} parts */
    static paragraphs(parts) {
        const data = TextSequence.normalize.call(this, parts);
        return data.values.filter(value => typeof value !== "string" || !Util.empty(value.trim()));
    }

    static emitParagraphs(values, out) {
        for (const value of values) {
            out.value(value);
            out.line(2);
        }
    }

    /**
     * @param {Record<string, TextValue>} variants
     * @param {TextValue} [defaultValue]
     */
    static variant(variants, defaultValue) {
        if (!TypeTester.isPlainObject(variants)) {
            throw new UtilError("Text variant requires a format map");
        }

        if (typeof defaultValue === "undefined") {
            defaultValue = variants.default;
        }

        defaultValue = this.normalize(typeof defaultValue === "undefined" ? "" : defaultValue);

        const values = new Map();

        let kind = TextSequence._kindOf(defaultValue);

        for (const [mode, input] of Object.entries(variants)) {
            if (mode === "default") {
                continue;
            }

            const value = this.normalize(input);
            values.set(mode, value);

            if (TextSequence._kindOf(value) === TextKinds.block) {
                kind = TextKinds.block;
            }
        }

        return { values, defaultValue, kind };
    }

    static emitVariant(data, out) {
        out.value(data.values.get(out.mode) ?? data.defaultValue);
    }

    static _kindOf(value) {
        if (!(value instanceof FormattedText)) {
            return TextKinds.inline;
        } else if (value.kind === TextKinds.item) {
            throw new UtilError("List item cannot be a text projection");
        }

        return value.kind;
    }
}

export default TextSequence;
