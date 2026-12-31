import { stripVTControlCharacters } from "node:util";

import TableOptions from "./TableOptions.js";

import Util from "../../../util/Util.js";
import { graphemes, graphemeWidth, isPrintableAscii, stringWidth } from "../../../util/misc/stringWidth.js";

import UtilError from "../../../errors/UtilError.js";

class TableCellLayout {
    static measure(str, tabSize, overflow) {
        if (isPrintableAscii(str)) {
            return [{ text: str, width: str.length, min: Util.empty(str) ? 0 : 1 }];
        }

        str = stripVTControlCharacters(str).replace(this._controls, "�");

        return str.split(/\r\n|[\r\n]/).map(text => {
            if (text.includes("\t")) {
                text = this._expandTabs(text, tabSize);
            }

            if (isPrintableAscii(text)) {
                return { text, width: text.length, min: Util.empty(text) ? 0 : 1 };
            } else if ([TableOptions.overflow.truncate, TableOptions.overflow.error].includes(overflow)) {
                return { text, width: stringWidth(text), min: 0 };
            }

            const parts = [];

            let width = 0,
                min = 0;

            for (const part of graphemes(text)) {
                const len = graphemeWidth(part);
                parts.push({ part, len });
                width += len;
                min = Math.max(min, len);
            }

            return { text, width, min, parts };
        });
    }

    static wrap(line, width, options) {
        const { overflow, ellipsis } = options;

        if (line.width <= width) {
            return [line];
        }

        const isError = overflow === TableOptions.overflow.error,
            isTooNarrow = overflow !== TableOptions.overflow.truncate && width < line.min;

        if (isError || isTooNarrow) {
            throw new UtilError("Table value exceeds available display width");
        }

        const parts =
            line.parts ??
            Array.from(graphemes(line.text), part => ({
                part,
                len: graphemeWidth(part)
            }));

        if (overflow === TableOptions.overflow.truncate) {
            const markerWidth = stringWidth(ellipsis),
                marker = markerWidth <= width ? ellipsis : "",
                avail = width - (markerWidth <= width ? markerWidth : 0);

            let used = 0,
                text = "";

            for (const { part, len } of parts) {
                if (used + len > avail) {
                    break;
                }

                text += part;
                used += len;
            }

            return [{ text: text + marker, width: used + (width - avail) }];
        }

        return this._wrapParts(parts, width, overflow === TableOptions.overflow.word);
    }

    static align(line, width, align, decimal) {
        const gap = width - line.width;

        switch (align) {
            case TableOptions.align.center: {
                const left = Math.floor(gap / 2);
                return " ".repeat(left) + line.text + " ".repeat(gap - left);
            }
            case TableOptions.align.decimal: {
                const left = decimal - line.decimal;

                if (left >= 0 && left <= gap) {
                    return " ".repeat(left) + line.text + " ".repeat(gap - left);
                }

                return " ".repeat(gap) + line.text;
            }
            case TableOptions.align.right:
                return " ".repeat(gap) + line.text;
            case TableOptions.align.justify:
                if (line.wrapped && gap > 0) {
                    return this._justify(line.text, gap);
                }

                break;
        }

        return line.text + " ".repeat(gap);
    }

    static _controls = /(?![\t\r\n])\p{Cc}/gu;

    static _expandTabs(text, size) {
        const parts = text.split("\t");

        let out = Util.first(parts),
            width = stringWidth(out);

        for (let i = 1; i < parts.length; i++) {
            const gap = size - (width % size);
            out += " ".repeat(gap) + parts[i];
            width += gap + stringWidth(parts[i]);
        }

        return out;
    }

    static _wrapParts(parts, width, words) {
        const lines = [];

        for (let start = 0; start < parts.length; ) {
            let end = start,
                used = 0;

            let space = -1,
                beforeSpace = 0;

            while (end < parts.length) {
                const { part, len } = parts[end];

                if (words && /^\s$/u.test(part) && end > start) {
                    space = end;
                    beforeSpace = used;
                }

                if (used + len > width) {
                    break;
                }

                used += len;
                end++;
            }

            const breaksWord = end < parts.length && space >= start,
                stop = breaksWord ? space : end;

            let text = "";

            for (let i = start; i < stop; i++) {
                text += parts[i].part;
            }

            lines.push({ text, width: breaksWord ? beforeSpace : used, wrapped: end < parts.length });
            start = breaksWord ? space + 1 : end;
        }

        return lines;
    }

    static _justify(text, gap) {
        const spaces = [...text.matchAll(/\s+(?=\S)/gu)].filter(match => match.index > 0);

        if (Util.empty(spaces)) {
            return text + " ".repeat(gap);
        }

        const each = Math.floor(gap / spaces.length),
            extra = gap % spaces.length;

        let out = "",
            start = 0;

        for (let i = 0; i < spaces.length; i++) {
            const end = spaces[i].index;
            out += text.slice(start, end) + " ".repeat(each + Number(i < extra));
            start = end;
        }

        return out + text.slice(start);
    }
}

export default TableCellLayout;
