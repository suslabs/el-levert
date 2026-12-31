import TableFormat from "../TableFormat.js";
import TableOptions from "../TableOptions.js";
import TablePaint from "../TablePaint.js";

import Util from "../../../../util/Util.js";

class HtmlTableFormat extends TableFormat {
    render(snapshot, options, values) {
        const presentation = snapshot._presentation,
            { caption, notes } = presentation;

        const lines = ["<table>"];

        if (caption != null) {
            lines.push(`<caption>${this._text(values.ancillary(caption))}</caption>`);
        }

        const count = snapshot.columnCount;

        for (const section of TableOptions.sections.values) {
            const grid = snapshot._grid(section);

            if (Util.empty(grid.rows)) {
                continue;
            }

            const tag = HtmlTableFormat._sections[section],
                type = section === TableOptions.sections.header ? "th" : "td",
                empty = `<${type}></${type}>`;

            const defaults = Array.from({ length: count }, (_, i) =>
                TableOptions.cellDefaults(presentation, snapshot._columnOptions(i), section)
            );

            lines.push(`<${tag}>`);

            for (let i = 0; i < grid.rows.length; i++) {
                const slots = grid.rows[i].slots;

                const fragments = [];

                let column = 0;

                for (const slot of slots) {
                    if (slot.column > column) {
                        fragments.push(empty.repeat(slot.column - column));
                    }

                    if (slot.row === i) {
                        const cell = grid.cell(slot);
                        fragments.push(this._cell(defaults, cell, type, values));
                    }

                    column = slot.end;
                }

                fragments.push(empty.repeat(count - column));
                lines.push(`<tr>${fragments.join("")}</tr>`);
            }

            lines.push(`</${tag}>`);
        }

        lines.push("</table>");

        for (const note of notes) {
            lines.push(`<p>${this._text(values.ancillary(note))}</p>`);
        }

        return lines.join("\n");
    }

    static _sections = { header: "thead", body: "tbody", footer: "tfoot" };
    static _entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

    _cell(defaults, cell, tag, values) {
        const col = defaults[cell.column],
            end = defaults[cell.column + cell.colSpan - 1];

        const options = TableOptions.cellPresentation(col, end, cell.options),
            styles = TablePaint.css(options.appearance);

        const align = options.align === TableOptions.align.decimal ? "right" : options.align;
        styles.push(`text-align:${align}`, `vertical-align:${options.verticalAlign}`);

        const attr = [];

        if (cell.colSpan > 1) {
            attr.push(`colspan="${cell.colSpan}"`);
        }

        if (cell.rowSpan > 1) {
            attr.push(`rowspan="${cell.rowSpan}"`);
        }

        attr.push(`style="${this._escape(styles.join(";"))}"`);

        return `<${tag} ${attr.join(" ")}>${this._text(values.cell(cell))}</${tag}>`;
    }

    _text(text) {
        return this._escape(text).replace(/\r\n|[\r\n]/g, "<br>");
    }

    _escape(text) {
        return text.replace(/[&<>"']/g, char => HtmlTableFormat._entities[char]);
    }
}

export default HtmlTableFormat;
