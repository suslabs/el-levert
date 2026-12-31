import TableCellLayout from "./TableCellLayout.js";
import TableOptions from "./TableOptions.js";
import TableWidths from "./TableWidths.js";

import Util from "../../../util/Util.js";
import { stringWidth } from "../../../util/misc/stringWidth.js";

import UtilError from "../../../errors/UtilError.js";

class TableLayout {
    constructor(snapshot, values, stream = false, offset = 0) {
        const options = snapshot._presentation;

        const style = options.style,
            horizontal = options.horizontalRules ?? style.horizontalRules,
            vertical = options.verticalRules ?? style.verticalRules;

        const { tabSize, overflow, maxWidth = Infinity } = options;

        this.options = options;

        this.frame = horizontal !== TableOptions.horizontalRules.none;
        this.rowRules = horizontal === TableOptions.horizontalRules.all;
        this.sectionRules =
            options.sectionRules ??
            [TableOptions.horizontalRules.sections, TableOptions.horizontalRules.all].includes(horizontal);

        this.inner = [TableOptions.verticalRules.inner, TableOptions.verticalRules.all].includes(vertical);
        this.outer = [TableOptions.verticalRules.frame, TableOptions.verticalRules.all].includes(vertical);
        this.gutter = this.inner ? 1 : options.columnGap;

        const columns = Array.from({ length: snapshot.columnCount }, (_, i) => snapshot._columnOptions(i)),
            lanes = columns.map(col => TableLayout._bounds(col, options));

        const frame = Util.empty(lanes) ? 0 : (lanes.length - 1) * this.gutter + 2 * Number(this.outer);

        if (!Number.isSafeInteger(frame)) {
            throw new UtilError("Invalid total table gutter width");
        }

        const widths = new TableWidths(lanes, this.gutter, frame, maxWidth);

        const ancillary = value => TableCellLayout.measure(values.ancillary(value), tabSize, overflow);

        this.caption = options.caption == null ? [] : ancillary(options.caption);
        this.notes = options.notes.flatMap(ancillary);

        const captionWidth = TableLayout._natural(this.caption),
            notesWidth = TableLayout._natural(this.notes),
            labelWidth = Math.max(captionWidth, notesWidth);

        this.sections = this._prepareSections(snapshot, columns, widths, values, offset);

        this.widths = widths.fit(stream ? 0 : labelWidth);
        this.starts = [Number(this.outer)];

        let x = Number(this.outer);

        for (const width of this.widths) {
            x += width + this.gutter;
            this.starts.push(x);
        }

        this.width = Util.empty(this.widths) ? 0 : x - this.gutter + Number(this.outer);
        this.labelWidth = Math.min(maxWidth, Math.max(this.width, labelWidth));

        const anchors = this._decimalAnchors(columns, stream);

        for (const section of Object.values(this.sections)) {
            this._shape(section, anchors);
        }

        this.caption = this.caption.flatMap(line => TableCellLayout.wrap(line, this.labelWidth, options));
        this.notes = this.notes.flatMap(line => TableCellLayout.wrap(line, this.labelWidth, options));
    }

    spanWidth(first, end) {
        return this.starts[end] - this.starts[first] - this.gutter;
    }

    static _bounds(col, options) {
        const left = col.paddingLeft ?? options.paddingLeft,
            right = col.paddingRight ?? options.paddingRight;

        const pad = left + right,
            min = (col.width ?? col.minWidth ?? 0) + pad,
            max = (col.width ?? col.maxWidth ?? Infinity) + pad;

        return { min: Math.max(min, 1), max };
    }

    static _natural(lines) {
        return lines.reduce((max, line) => Math.max(max, line.width), 0);
    }

    _rowRules(grid, section, rulesAfter) {
        const isBody = section === TableOptions.sections.body,
            lastRow = grid.rows.length - 1;

        return grid.rows.map((_, i) => {
            if (i >= lastRow) {
                return false;
            }

            return this.rowRules || (isBody && rulesAfter.has(i));
        });
    }

    _prepareSections(snapshot, columns, widths, values, offset) {
        const options = this.options,
            rulesAfter = new Set(options.rulesAfter);

        const sections = {};

        for (const section of TableOptions.sections.values) {
            const grid = snapshot._grid(section),
                rules = this._rowRules(grid, section, rulesAfter);

            const defaults = columns.map(col => TableOptions.cellDefaults(options, col, section)),
                prepared = this._prepare(grid, defaults, widths, values, offset);

            sections[section] = { grid, rules, prepared };
        }

        return sections;
    }

    _prepareCell(grid, slot, defaults, widths, values, offset) {
        const options = this.options,
            cell = grid.cell(slot);

        const first = defaults[slot.column],
            last = defaults[slot.end - 1];

        const props = TableOptions.cellPresentation(first, last, cell.options);

        if (offset > 0 && cell.section === TableOptions.sections.body) {
            cell.row += offset;
        }

        const text = TableCellLayout.measure(values.cell(cell), options.tabSize, props.overflow),
            natural = TableLayout._natural(text);

        let min = 0;

        switch (props.overflow) {
            case TableOptions.overflow.error:
                min = natural;
                break;
            case TableOptions.overflow.wrap:
            case TableOptions.overflow.word:
                min = text.reduce((max, line) => Math.max(max, line.min), 0);
                break;
        }

        const pad = props.paddingLeft + props.paddingRight;
        widths.demand(slot.column, slot.end, min + pad, natural + pad);

        return { slot, props, text };
    }

    _prepare(grid, defaults, widths, values, offset) {
        return grid.rows.map(row =>
            row.anchors.map(slot => this._prepareCell(grid, slot, defaults, widths, values, offset))
        );
    }

    _decimalAnchors(columns, stream) {
        const anchors = columns.map(col => col.decimalAnchor ?? null);

        if (stream) {
            return anchors;
        }

        for (const { prepared } of Object.values(this.sections)) {
            for (const row of prepared) {
                for (const { slot, props, text } of row) {
                    if (props.align !== TableOptions.align.decimal) {
                        continue;
                    }

                    const { column, end } = slot;

                    if (end !== column + 1) {
                        continue;
                    }

                    if (typeof columns[column].decimalAnchor !== "undefined") {
                        continue;
                    }

                    let left = anchors[column] ?? 0;

                    for (const line of text) {
                        const idx = line.text.lastIndexOf(props.decimalSeparator);
                        line.decimal = idx < 0 ? line.width : stringWidth(line.text.slice(0, idx));
                        left = Math.max(left, line.decimal);
                    }

                    anchors[column] = left;
                }
            }
        }

        return anchors;
    }

    _shape(section, anchors) {
        const { prepared, rules } = section;

        const heights = prepared.map(() => 1),
            spans = [];

        for (const row of prepared) {
            for (const cell of row) {
                const { slot, props, text } = cell;

                const width = this.spanWidth(slot.column, slot.end) - props.paddingLeft - props.paddingRight,
                    decimal = slot.end === slot.column + 1 ? anchors[slot.column] : null;

                let lines = text;

                if (!text.every(line => line.width <= width)) {
                    lines = text.flatMap(line => TableCellLayout.wrap(line, width, props));
                }

                if (props.align === TableOptions.align.decimal && decimal !== null) {
                    for (const line of lines) {
                        if (typeof line.decimal === "undefined") {
                            const idx = line.text.lastIndexOf(props.decimalSeparator);
                            line.decimal = idx < 0 ? line.width : stringWidth(line.text.slice(0, idx));
                        }
                    }
                }

                cell.width = width;
                cell.lines = lines;
                cell.decimal = decimal;

                if (slot.endRow === slot.row + 1) {
                    heights[slot.row] = Math.max(heights[slot.row], lines.length);
                } else {
                    spans.push(cell);
                }
            }
        }

        spans.sort((a, b) => a.slot.endRow - b.slot.endRow);

        for (const { slot, lines } of spans) {
            let available = 0;

            for (let i = slot.row; i < slot.endRow; i++) {
                available += heights[i] + Number(i + 1 < slot.endRow && rules[i]);
            }

            heights[slot.endRow - 1] += Math.max(0, lines.length - available);
        }

        const offsets = [0];

        for (let i = 0; i < heights.length; i++) {
            offsets.push(offsets[i] + heights[i] + Number(rules[i]));
        }

        section.heights = heights;
        section.offsets = offsets;
    }
}

export default TableLayout;
