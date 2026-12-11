import Util from "../Util.js";
import ArrayUtil from "../ArrayUtil.js";
import TypeTester from "../TypeTester.js";
import ObjectUtil from "../ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

// prettier-ignore
const charsets = Object.freeze({
    "light": {
        corner: {
            topLeft: "┌",
            topRight: "┐",
            bottomLeft: "└",
            bottomRight: "┘"
        },
        horizontal: {
            line: "─",
            crossDown: "┬",
            crossUp: "┴"
        },
        vertical: {
            line: "│",
            crossRight: "├",
            crossLeft: "┤"
        },
        middle: {
            cross: "┼"
        }
    },

    "heavy": {
        corner: {
            topLeft: "┏",
            topRight: "┓",
            bottomLeft: "┗",
            bottomRight: "┛"
        },
        horizontal: {
            line: "━",
            crossDown: "┳",
            crossUp: "┻"
        },
        vertical: {
            line: "┃",
            crossRight: "┣",
            crossLeft: "┫"
        },
        middle: {
            cross: "╋"
        }
    },

    "doubleHorizontal": {
        corner: {
            topLeft: "╒",
            topRight: "╕",
            bottomLeft: "╘",
            bottomRight: "╛"
        },
        horizontal: {
            line: "═",
            crossDown: "╥",
            crossUp: "╧"
        },
        vertical: {
            line: "│",
            crossRight: "╞",
            crossLeft: "╡"
        },
        middle: {
            cross: "╪"
        }
    },

    "doubleVertical": {
        corner: {
            topLeft: "╓",
            topRight: "╖",
            bottomLeft: "╙",
            bottomRight: "╜"
        },
        horizontal: {
            line: "─",
            crossDown: "╥",
            crossUp: "╨"
        },
        vertical: {
            line: "║",
            crossRight: "╟",
            crossLeft: "╢"
        },
        middle: {
            cross: "╫"
        }
    },

    "double": {
        corner: {
            topLeft: "╔",
            topRight: "╗",
            bottomLeft: "╚",
            bottomRight: "╝"
        },
        horizontal: {
            line: "═",
            crossDown: "╦",
            crossUp: "╩"
        },
        vertical: {
            line: "║",
            crossRight: "╠",
            crossLeft: "╣"
        },
        middle: {
            cross: "╬"
        }
    }
});

const TableUtil = Object.freeze({
    padLine: (line, widths, extraSpaces, centerText) => {
        return line.map((str, i) => {
            const endPad = widths[i];

            if (centerText) {
                const sides = endPad - str.length;

                if (sides <= 0) {
                    return str;
                }

                const left = Math.floor(sides / 2),
                    right = sides - left;

                return " ".repeat(left) + str + " ".repeat(right);
            } else {
                return " ".repeat(extraSpaces) + str.padEnd(endPad);
            }
        });
    }
});

const Lines = Object.freeze({
    line: (horizontalChar, leftChar, rightChar, crossChar) => widths => {
        const segment = widths.map(w => horizontalChar.repeat(w)).join(crossChar);
        return ArrayUtil.concat(leftChar, segment, rightChar);
    },

    topSeparatorLine: charset =>
        Lines.line(
            charset.horizontal.line,
            charset.corner.topLeft,
            charset.corner.topRight,
            charset.horizontal.crossDown
        ),

    bottomSeparatorLine: charset =>
        Lines.line(
            charset.horizontal.line,
            charset.corner.bottomLeft,
            charset.corner.bottomRight,
            charset.horizontal.crossUp
        ),

    middleSeparatorLine: (charset, sideLines) =>
        Lines.line(
            charset.horizontal.line,
            sideLines ? charset.vertical.crossRight : "",
            sideLines ? charset.vertical.crossLeft : "",
            charset.middle.cross
        ),

    insertSeparator: (charset, sideLines) => line => {
        const separator = charset.vertical.line;
        return sideLines ? `${separator}${line.join(separator)}${separator}` : line.join(separator);
    }
});

class Table {
    static defaultStyle = "light";

    constructor(columns, rows, style, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.columns = columns ?? {};
        this.rows = rows ?? {};

        this.extraSpaces = options.extraSpaces ?? 0;
        this.centerText = options.center ?? false;
        this.sideLines = options.sideLines ?? true;

        if (!Number.isSafeInteger(this.extraSpaces) || this.extraSpaces < 0) {
            throw new UtilError("Table padding must be a nonnegative integer", this.extraSpaces);
        } else if (typeof this.centerText !== "boolean" || typeof this.sideLines !== "boolean") {
            throw new UtilError("Table alignment and side lines options must be boolean", options);
        }

        this._customChars = options.customCharset;
        this.style = style ?? Table.defaultStyle;
    }

    get style() {
        return this._style;
    }

    set style(style) {
        if (style === "custom") {
            Table._validateCharset(this._customChars);
        } else {
            style = TypeTester.normalizeEnum(style, Table._styles, "style", UtilError);
        }

        this._style = style;
    }

    get charset() {
        return this._style === "custom" ? this._customChars : charsets[this._style];
    }

    get columnIds() {
        const colIds = Object.keys(this.columns);
        return Util.empty(colIds) ? null : colIds;
    }

    get columnNames() {
        const colNames = Object.values(this.columns);
        return Util.empty(colNames) ? null : colNames;
    }

    columnWidths() {
        return this._layout().widths;
    }

    maxRowHeight() {
        const colIds = this.columnIds;

        if (colIds === null) {
            return 0;
        }

        let height = 0;

        for (const id of colIds) {
            const column = this.rows[id];
            height = Math.max(height, Array.isArray(column) ? column.length : Number(column != null));
        }

        return height;
    }

    getLines() {
        return Array.from(this._lines(this._layout()), entry => entry.values);
    }

    draw(columns, rows) {
        const layout = this._layout(columns, rows),
            widths = layout.widths;

        const charset = this.charset,
            separate = Lines.insertSeparator(charset, this.sideLines);

        const lines = [];

        if (this.sideLines) {
            lines.push(Lines.topSeparatorLine(charset)(widths));
        }

        let header = true;

        for (const { row, values } of this._lines(layout)) {
            if (header && row > 0) {
                lines.push(Lines.middleSeparatorLine(charset, this.sideLines)(widths));
                header = false;
            }

            lines.push(separate(TableUtil.padLine(values, widths, this.extraSpaces, this.centerText)));
        }

        if (this.sideLines) {
            lines.push(Lines.bottomSeparatorLine(charset)(widths));
        }

        return lines.join("\n");
    }

    static _styles = new Set(Object.keys(charsets));

    static _validateCharset(custom) {
        if (!TypeTester.isObject(custom)) {
            throw new UtilError("No custom charset object provided");
        }

        for (const [section, entries] of Object.entries(charsets.light)) {
            for (const key of Object.keys(entries)) {
                if (typeof custom[section]?.[key] !== "string") {
                    throw new UtilError("Invalid custom table charset", { section, key });
                }
            }
        }
    }

    _layout(headings = this.columns, rows = this.rows) {
        const columns = [],
            widths = [];

        let height = 1;

        for (const [id, heading] of Object.entries(headings)) {
            const values = rows[id],
                data = Array.isArray(values) ? values : values == null ? [] : [values];

            const cells = [];
            let width = 0;

            for (let i = -1; i < data.length; i++) {
                const value = i < 0 ? heading : data[i];
                const lines = String(value ?? "").split(/\r\n|\r|\n/);
                cells.push(lines);

                for (const line of lines) {
                    width = Math.max(width, line.length);
                }
            }

            height = Math.max(height, cells.length);
            columns.push(cells);
            widths.push(width + 2 * this.extraSpaces);
        }

        return Util.empty(columns) ? { columns: [[[""]]], widths: [0], height } : { columns, widths, height };
    }

    *_lines(layout) {
        const { columns, height } = layout;

        for (let row = 0; row < height; row++) {
            const cells = columns.map(column => column[row] ?? []),
                lines = ArrayUtil.maxLength(cells, "array");

            for (let i = 0; i < lines; i++) {
                yield { row, values: cells.map(cell => cell[i] ?? "") };
            }
        }
    }
}

function drawTable(columns, rows, style, options) {
    const table = new Table(columns, rows, style, options);
    return table.draw();
}

export { Table, drawTable };
