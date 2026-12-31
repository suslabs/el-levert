import TableOptions from "./TableOptions.js";

import UtilError from "../../../errors/UtilError.js";

/** @import TableSnapshot from "./TableSnapshot.js" */
/** @import TableValues from "./TableValues.js" */
/** @import { OutputOptions } from "./TableOptions.js" */

class TableFormat {
    /**
     * @param {TableSnapshot} snapshot
     * @param {OutputOptions} options
     * @param {TableValues} values
     * @returns {string}
     */
    render(snapshot, options, values) {
        throw new UtilError("Table format does not implement rendering");
    }

    *_sections(snapshot) {
        for (const section of TableOptions.sections.values) {
            yield [section, this._rows(snapshot._grid(section))];
        }
    }

    *_rows(grid) {
        for (const row of grid.rows) {
            yield row.anchors.map(slot => grid.cell(slot));
        }
    }

    _rectangular(cells, columns, values, unsupported) {
        const strict = unsupported === TableOptions.unsupported.error;

        const row = Array(columns).fill("");

        for (const cell of cells) {
            const hasSpan = cell.rowSpan > 1 || cell.colSpan > 1;

            if (strict && hasSpan) {
                throw new UtilError("Table export cannot represent spans", {
                    section: cell.section,
                    row: cell.row,
                    column: cell.column
                });
            }

            row[cell.column] = values.cell(cell);
        }

        return row;
    }
}

export default TableFormat;
