import TableCellLayout from "./TableCellLayout.js";
import TableOptions from "./TableOptions.js";
import TablePaint from "./TablePaint.js";

import Util from "../../../util/Util.js";

class TableCanvas {
    constructor(layout, ansi) {
        this._layout = layout;
        this._ansi = ansi;

        const { charset, glyphs } = layout.options.style;

        this._glyphs = glyphs;
        this._pipe = charset.upDown;
        this._stroke = charset.leftRight;
    }

    *lines() {
        yield* this.caption();

        let edge = null;

        for (const section of TableOptions.sections.values) {
            if (this.hasRows(section)) {
                yield* this.section(section, edge);
                edge = this.end(section);
            }
        }

        const bottom = this.finish(edge);

        if (bottom !== null) {
            yield bottom;
        }

        yield* this.notes();
    }

    hasRows(section) {
        return this._layout.width > 0 && !Util.empty(this._layout.sections[section].heights);
    }

    *caption() {
        const { caption, width, labelWidth, options } = this._layout;

        for (const line of caption) {
            yield this._label(line, line.width <= width ? width : labelWidth, options.captionAlign);
        }
    }

    *notes() {
        for (const line of this._layout.notes) {
            yield line.text;
        }
    }

    *section(name, edge) {
        const layout = this._layout,
            section = layout.sections[name];

        const { heights, grid, offsets, rules } = section,
            first = Util.first(grid.rows).slots;

        if (edge === null) {
            if (layout.frame) {
                yield this._rule(null, first);
            }
        } else {
            const drawRule = edge.name === name ? layout.rowRules : layout.sectionRules;

            if (drawRule) {
                yield this._rule(edge.slots, first);
            }
        }

        for (let i = 0; i < heights.length; i++) {
            const slots = grid.rows[i].slots;

            for (let y = offsets[i]; y < offsets[i] + heights[i]; y++) {
                yield this._row(section, slots, y);
            }

            if (rules[i]) {
                yield this._rule(slots, grid.rows[i + 1].slots, section, offsets[i + 1] - 1);
            }
        }
    }

    end(name) {
        const rows = this._layout.sections[name].grid.rows;
        return { name, slots: Util.last(rows).slots };
    }

    finish(edge) {
        return edge !== null && this._layout.frame ? this._rule(edge.slots, null) : null;
    }

    _label(line, width, align) {
        const extra = width - line.width;

        switch (align) {
            case TableOptions.captionAlign.center:
                return " ".repeat(Math.floor(extra / 2)) + line.text;
            case TableOptions.captionAlign.right:
                return " ".repeat(extra) + line.text;
            default:
                return line.text;
        }
    }

    _paint(text, paint) {
        return this._ansi ? TablePaint.ansi(text, paint) : text;
    }

    _border(text) {
        return this._paint(text, this._layout.options.borderAppearance);
    }

    _cell(section, slot, y) {
        const { offsets, rules, prepared } = section;

        const { props, width, lines, decimal } = prepared[slot.row][slot.idx];

        const height = offsets[slot.endRow] - offsets[slot.row] - Number(rules[slot.endRow - 1]),
            spare = height - lines.length;

        let shift = 0;

        switch (props.verticalAlign) {
            case TableOptions.verticalAlign.middle:
                shift = Math.floor(spare / 2);
                break;
            case TableOptions.verticalAlign.bottom:
                shift = spare;
                break;
        }

        const line = lines[y - offsets[slot.row] - shift];

        const align =
                props.align === TableOptions.align.decimal && decimal === null ? TableOptions.align.right : props.align,
            text = line == null ? " ".repeat(width) : TableCellLayout.align(line, width, align, decimal);

        const padded = " ".repeat(props.paddingLeft) + text + " ".repeat(props.paddingRight);
        return this._paint(padded, props.appearance);
    }

    _row(section, slots, y) {
        const { widths, outer, inner, gutter } = this._layout;

        const pipe = this._border(this._pipe),
            side = outer ? pipe : "",
            gap = inner ? pipe : " ".repeat(gutter);

        let out = side;

        let k = 0;

        for (let i = 0; i < widths.length; ) {
            const slot = slots[k];

            if (i > 0) {
                out += gap;
            }

            if (slot?.column === i) {
                out += this._cell(section, slot, y);
                i = slot.end;
                k++;
            } else {
                out += " ".repeat(widths[i]);
                i++;
            }
        }

        return out + side;
    }

    _rule(up, down, section = null, y = 0) {
        const { widths, outer, inner, gutter } = this._layout;

        let out = "";

        let a = 0,
            b = 0;

        let starts = false;

        for (let i = 0; i < widths.length; ) {
            while (up !== null && a < up.length && up[a].end <= i) {
                a++;
            }

            while (down !== null && b < down.length && down[b].end <= i) {
                b++;
            }

            const above = up?.[a],
                below = down?.[b];

            const continues = section !== null && above === below && above?.column === i;

            if (i === 0 && outer) {
                out += this._border(this._glyphs[this._mask(up !== null, down !== null, false, !continues)]);
            } else if (i > 0 && inner) {
                const hasUp = up !== null && !(above?.column < i),
                    hasDown = down !== null && !(below?.column < i);

                out += this._border(this._glyphs[this._mask(hasUp, hasDown, starts, !continues)]);
            } else if (i > 0) {
                out += starts || !continues ? this._border(this._stroke.repeat(gutter)) : " ".repeat(gutter);
            }

            if (continues) {
                out += this._cell(section, above, y);
                i = above.end;
            } else {
                out += this._border(this._stroke.repeat(widths[i]));
                i++;
            }

            starts = !continues;
        }

        if (outer) {
            out += this._border(this._glyphs[this._mask(up !== null, down !== null, starts, false)]);
        }

        return out;
    }

    _mask(up, down, left, right) {
        return Number(up) | (Number(right) << 1) | (Number(down) << 2) | (Number(left) << 3);
    }
}

export default TableCanvas;
