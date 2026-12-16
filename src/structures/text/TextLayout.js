import FormattedText from "./FormattedText.js";
import TextKinds from "./TextKinds.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextValue } from "./FormattedText.js" */
/** @import TextFormatter from "./TextFormatter.js" */

class TextLayout {
    /**
     * @param {TextFormatter} formatter
     * @param {TextValue} value
     * @param {1|2|3} [level]
     */
    static heading(formatter, value, level = 1) {
        if (!Number.isSafeInteger(level) || level < 1 || level > 3) {
            throw new UtilError("Text heading level must be 1, 2, or 3", level);
        }

        return { value: formatter.inline(value), level };
    }

    static emitHeading(data, out) {
        out.value(data.value);
    }

    /**
     * @param {TextFormatter} formatter
     * @param {TextValue} value
     * @param {number} [spaces]
     */
    static indent(formatter, value, spaces = 4) {
        if (!Number.isSafeInteger(spaces) || spaces < 0) {
            throw new UtilError("Text indentation must be a nonnegative integer", spaces);
        }

        return { value: formatter.normalize(value), prefix: " ".repeat(spaces) };
    }

    static emitIndent(data, out) {
        out.prefix(data.prefix, data.prefix, () => out.value(data.value));
    }

    /**
     * @param {TextFormatter} formatter
     * @param {TextValue} value
     * @param {FormattedText} [children]
     */
    static item(formatter, value, children) {
        value = formatter.normalize(value);

        if (typeof children === "undefined") {
            return { value };
        } else if (!(children instanceof FormattedText) || children.operation.name !== "list") {
            throw new UtilError("List item's children must be a list");
        }

        return { value, children };
    }

    static emitItem(data, out) {
        out.value(data.value);

        if (typeof data.children !== "undefined") {
            out.line();
            out.value(data.children);
        }
    }

    /**
     * @param {TextFormatter} formatter
     * @param {TextValue[]} items
     * @param {{ordered?: boolean, start?: number}} [options]
     */
    static list(formatter, items, options) {
        if (!Array.isArray(items)) {
            throw new UtilError("Text list requires an array");
        }

        options = ObjectUtil.guaranteeObject(options);

        const ordered = options.ordered ?? false,
            start = options.start ?? 1;

        if (typeof ordered !== "boolean") {
            throw new UtilError("Text list ordering must be boolean", ordered);
        } else if (!Number.isSafeInteger(start) || start < 1) {
            throw new UtilError("Text list start must be a positive safe integer", start);
        } else if (items.length - 1 > Number.MAX_SAFE_INTEGER - start) {
            throw new UtilError("Text list numbering exceeds the safe integer range", start);
        }

        return { items: items.map(value => formatter.normalize(value)), ordered, start };
    }

    static emitList(data, out, minIndent = 4) {
        const { items, ordered, start } = data;

        for (let i = 0; i < items.length; i++) {
            const prefix = ordered ? `${start + i}. ` : "- ",
                continuation = " ".repeat(Math.max(prefix.length, minIndent));

            out.prefix(prefix, continuation, () => out.item(items[i]), { empty: true });
            out.line();
        }
    }

    /**
     * @param {TextFormatter} formatter
     * @param {[TextValue, TextValue][]} entries
     * @param {{separator?: TextValue, boldLabels?: boolean}} [options]
     */
    static keyValues(formatter, entries, options) {
        if (!Array.isArray(entries)) {
            throw new UtilError("Text entries must be an array of key/value pairs");
        }

        options = ObjectUtil.guaranteeObject(options);

        const rawSeparator = options.separator ?? ": ",
            separator = formatter.inline(rawSeparator),
            blockSeparator = typeof rawSeparator === "string" ? formatter.inline(rawSeparator.trimEnd()) : separator;

        const boldLabels = options.boldLabels ?? false;

        if (typeof boldLabels !== "boolean") {
            throw new UtilError("Invalid text label emphasis", boldLabels);
        }

        const values = entries.map(pair => {
            if (!Array.isArray(pair) || pair.length !== 2) {
                throw new UtilError("Text entry must be a key/value pair", pair);
            }

            const [label, value] = pair;
            return [boldLabels ? formatter.helpers.bold(label) : formatter.inline(label), formatter.normalize(value)];
        });

        return { values, separator, blockSeparator };
    }

    static emitKeyValues(data, out) {
        const { values, separator, blockSeparator } = data;

        for (const [label, value] of values) {
            const isBlock = value instanceof FormattedText && value.kind === TextKinds.block;

            out.value(label);

            if (isBlock) {
                out.value(blockSeparator);
                out.value(value);
            } else {
                out.value(separator);
                out.prefix("    ", "    ", () => out.value(value));
            }

            out.line();
        }
    }
}

export default TextLayout;
