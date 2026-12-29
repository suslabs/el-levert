import TablePaint from "./TablePaint.js";
import TableStyle from "./TableStyle.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import TypeTester from "../../../util/TypeTester.js";

import UtilError from "../../../errors/UtilError.js";

/** @typedef {"left"|"center"|"right"|"justify"|"decimal"} Align */
/** @typedef {{foreground?: string, background?: string, bold?: boolean, dim?: boolean, underline?: boolean}} Paint */
/** @typedef {{align?: Align, verticalAlign?: "top"|"middle"|"bottom", paddingLeft?: number, paddingRight?: number, overflow?: "word"|"wrap"|"truncate"|"error", ellipsis?: string, decimalSeparator?: string, appearance?: Paint}} CellOptions */
/** @typedef {{section: "header"|"body"|"footer", row: number, column: number}} CellPosition */
/** @typedef {(value: any, cell: CellPosition|null) => any} ValueFormatter */
/** @typedef {CellOptions & {id?: string, title?: any, width?: number, minWidth?: number, maxWidth?: number, decimalAnchor?: number, formatValue?: ValueFormatter}} ColumnOptions */
/** @typedef {CellOptions & {value: any, rowSpan?: number, colSpan?: number}} CellInput */
/** @typedef {readonly unknown[]} TableRow */
/** @typedef {readonly TableRow[]} TableRows */
/** @typedef {"none"|"frame"|"sections"|"all"} HorizontalRules */
/** @typedef {"none"|"frame"|"inner"|"all"} VerticalRules */
/** @typedef {"ascii"|"square"|"rounded"|"heavy"|"double"|"outline"|"horizontal"|"borderless"|{charset: Record<string, string>, horizontalRules?: HorizontalRules, verticalRules?: VerticalRules}} Style */
/** @typedef {CellOptions & {style?: Style, horizontalRules?: HorizontalRules, verticalRules?: VerticalRules, sectionRules?: boolean, rulesAfter?: number[], columnGap?: number, tabSize?: number, maxWidth?: number, caption?: any, captionAlign?: "left"|"center"|"right", notes?: any[], headerAppearance?: Paint, bodyAppearance?: Paint, footerAppearance?: Paint, borderAppearance?: Paint}} Presentation */
/** @typedef {Presentation & {header?: TableRows, footer?: TableRows, columns?: readonly (ColumnOptions|null|undefined)[]}} TableOptionsInput */
/** @typedef {"text"|"ansi"} MonospaceFormat */
/** @typedef {MonospaceFormat|"html"|"markdown"|"csv"|"tsv"|"json"} OutputFormat */
/** @typedef {{presentation?: Presentation, formatValue?: ValueFormatter, unsupported?: "error"|"flatten", includeHeader?: boolean, includeFooter?: boolean, includePresentation?: boolean}} OutputOptions */

class TableOptions {
    static sections = Object.freeze(["header", "body", "footer"]);

    static section(section) {
        if (!TableOptions.sections.includes(section)) {
            throw new UtilError("Invalid table section", { section });
        }

        return section;
    }

    static index(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
        if (!Number.isSafeInteger(value) || value < min || value > max) {
            throw new UtilError(`Invalid table ${name}`, { value, min, max });
        }

        return value;
    }

    static rows(rows) {
        if (!Array.isArray(rows)) {
            throw new UtilError("Table rows must be an array");
        }

        return Array.from(rows, (row, i) => {
            if (!Array.isArray(row)) {
                throw new UtilError("Table row must be an array", { row: i });
            }

            return { cells: Array.from(row, TableOptions.cell), width: 0 };
        });
    }

    static cell(value) {
        if (value == null) {
            return null;
        }

        if (!TypeTester.isPlainObject(value) || !Object.hasOwn(value, "value")) {
            return { value, rowSpan: 1, colSpan: 1, options: TableOptions._empty };
        }

        const rowSpan = TableOptions.index(value.rowSpan ?? 1, "row span", 1),
            colSpan = TableOptions.index(value.colSpan ?? 1, "column span", 1);

        return { value: value.value, rowSpan, colSpan, options: TableOptions._normalize(value, TableOptions._cell) };
    }

    static columns(columns) {
        if (!Array.isArray(columns)) {
            throw new UtilError("Table columns must be an array");
        }

        return Array.from(columns, col => TableOptions.column(col));
    }

    static column(options, base = TableOptions._empty) {
        const col = TableOptions._normalize(options, TableOptions._column, base),
            { width, minWidth = 0, maxWidth = Infinity } = col;

        if (minWidth > maxWidth || (typeof width !== "undefined" && (width < minWidth || width > maxWidth))) {
            throw new UtilError("Incompatible table column widths");
        }

        return col;
    }

    static columnIds(columns) {
        const ids = new Map();

        for (let i = 0; i < columns.length; i++) {
            const id = columns[i].id;

            if (typeof id !== "undefined") {
                if (ids.has(id)) {
                    throw new UtilError("Duplicate table column ID", { id });
                }

                ids.set(id, i);
            }
        }

        return ids;
    }

    static presentation(options, count, base = TableOptions._defaults) {
        const result = TableOptions._normalize(options, TableOptions._presentation, base);

        for (const idx of result.rulesAfter) {
            TableOptions.index(idx, "rule position", 0, count - 2);
        }

        return result;
    }

    static draw(options) {
        options = ObjectUtil.guaranteeObject(options);

        const draw = TableOptions._normalize(options, TableOptions._draw);
        return ObjectUtil.setValuesWithDefaults({}, draw, TableOptions._drawDefaults);
    }

    static cellDefaults(presentation, col, section) {
        const { align, verticalAlign, overflow, ellipsis, decimalSeparator, paddingLeft, paddingRight } = presentation;

        const sectionPaint = presentation[`${section}Appearance`];

        return {
            align,
            verticalAlign,
            overflow,
            ellipsis,
            decimalSeparator,
            paddingLeft,
            paddingRight,
            ...col,
            appearance: { ...presentation.appearance, ...sectionPaint, ...col.appearance }
        };
    }

    static cellPresentation(base, end, options) {
        if (base === end && options === TableOptions._empty) {
            return base;
        }

        return {
            ...base,
            paddingRight: end.paddingRight,
            ...options,
            appearance: options.appearance == null ? base.appearance : { ...base.appearance, ...options.appearance }
        };
    }

    static _empty = Object.freeze({});
    static _emptyArray = Object.freeze([]);

    static _enum(value, name, allowed) {
        if (!allowed.includes(value)) {
            throw new UtilError(`Invalid table ${name}`, { value });
        }

        return value;
    }

    static _expect(value, name, test) {
        if (!test(value)) {
            throw new UtilError(`Invalid table ${name}`, { value });
        }

        return value;
    }

    static _paint(value, name) {
        TableOptions._expect(value, name, TypeTester.isPlainObject);
        return TableOptions._normalize(value, TableOptions._paintFields);
    }

    static _color(value, name) {
        return TableOptions._expect(value, name, TablePaint.validColor);
    }

    static _normalize(options, fields, base = TableOptions._empty) {
        options = ObjectUtil.guaranteeObject(options);

        const result = { ...base };

        for (const key of Object.keys(options)) {
            if (Object.hasOwn(fields, key)) {
                const value = options[key];

                if (typeof value !== "undefined") {
                    result[key] = fields[key](value, key);
                }
            }
        }

        return Object.freeze(result);
    }

    static _boolean = (value, key) => TableOptions._expect(value, key, val => typeof val === "boolean");
    static _label = (value, key) => TableOptions._expect(value, key, Util.nonemptyString);
    static _callback = (value, key) => TableOptions._expect(value, key, val => typeof val === "function");
    static _positive = (value, key) => TableOptions.index(value, key, 1);
    static _nonnegative = (value, key) => TableOptions.index(value, key);
    static _identity = value => value;

    static _paintFields = {
        foreground: TableOptions._color,
        background: TableOptions._color,
        bold: TableOptions._boolean,
        dim: TableOptions._boolean,
        underline: TableOptions._boolean
    };

    static _cell = {
        align: (value, key) => TableOptions._enum(value, key, ["left", "center", "right", "justify", "decimal"]),
        verticalAlign: (value, key) => TableOptions._enum(value, key, ["top", "middle", "bottom"]),
        overflow: (value, key) => TableOptions._enum(value, key, ["word", "wrap", "truncate", "error"]),
        paddingLeft: TableOptions._nonnegative,
        paddingRight: TableOptions._nonnegative,
        decimalSeparator: (value, key) =>
            TableOptions._expect(value, key, val => Util.nonemptyString(val) && !/[\p{Cc}]/u.test(val)),
        ellipsis: (value, key) =>
            TableOptions._expect(value, key, val => typeof val === "string" && !/[\p{Cc}]/u.test(val)),
        appearance: TableOptions._paint
    };

    static _column = {
        ...TableOptions._cell,
        id: TableOptions._label,
        title: TableOptions._identity,
        width: TableOptions._positive,
        minWidth: TableOptions._nonnegative,
        maxWidth: TableOptions._positive,
        decimalAnchor: TableOptions._nonnegative,
        formatValue: TableOptions._callback
    };

    static _presentation = {
        ...TableOptions._cell,
        style: value => TableStyle.resolve(value),
        horizontalRules: (value, key) => TableOptions._enum(value, key, TableStyle.horizontalModes),
        verticalRules: (value, key) => TableOptions._enum(value, key, TableStyle.verticalModes),
        sectionRules: TableOptions._boolean,
        rulesAfter: (value, key) => Object.freeze(ArrayUtil.unique(TableOptions._expect(value, key, Array.isArray))),
        columnGap: TableOptions._nonnegative,
        tabSize: TableOptions._positive,
        maxWidth: TableOptions._positive,
        caption: TableOptions._identity,
        captionAlign: (value, key) => TableOptions._enum(value, key, ["left", "center", "right"]),
        notes: (value, key) => Object.freeze(Array.from(TableOptions._expect(value, key, Array.isArray))),
        headerAppearance: TableOptions._paint,
        bodyAppearance: TableOptions._paint,
        footerAppearance: TableOptions._paint,
        borderAppearance: TableOptions._paint
    };

    static _defaults = Object.freeze({
        style: TableStyle.resolve("rounded"),
        rulesAfter: TableOptions._emptyArray,
        columnGap: 2,
        tabSize: 4,
        align: "left",
        verticalAlign: "top",
        overflow: "word",
        ellipsis: "…",
        paddingLeft: 0,
        paddingRight: 0,
        decimalSeparator: ".",
        captionAlign: "center",
        notes: TableOptions._emptyArray
    });

    static _draw = {
        format: (value, key) => TableOptions._enum(value, key, ["text", "ansi"]),
        presentation: TableOptions._identity,
        formatValue: TableOptions._callback,
        unsupported: (value, key) => TableOptions._enum(value, key, ["error", "flatten"]),
        includeHeader: TableOptions._boolean,
        includeFooter: TableOptions._boolean,
        includePresentation: TableOptions._boolean
    };

    static _drawDefaults = {
        format: "text",
        unsupported: "error",
        includeHeader: true,
        includeFooter: true,
        includePresentation: false
    };
}

export default TableOptions;
