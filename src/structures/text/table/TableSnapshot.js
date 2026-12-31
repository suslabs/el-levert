import TableOptions from "./TableOptions.js";

import UtilError from "../../../errors/UtilError.js";

class TableSnapshot {
    constructor(grids, columns, ids, presentation) {
        this._grids = grids;
        this._columns = columns;
        this._ids = ids;
        this._presentation = presentation;
    }

    get columnCount() {
        return Math.max(this._columns.length, ...Object.values(this._grids).map(grid => grid.width));
    }

    get presentation() {
        return { ...this._presentation, style: this._presentation.style.value };
    }

    rowCount(section = TableOptions.sections.body) {
        return this._grid(section).rows.length;
    }

    getColumn(column) {
        return this._columnOptions(this._column(column));
    }

    getRow(row, section = TableOptions.sections.body) {
        const grid = this._grid(section);
        TableOptions.index(row, "row", 0, grid.rows.length - 1);

        return this._rowView(row, section);
    }

    getCell(row, column, section = TableOptions.sections.body) {
        const grid = this._grid(section);
        TableOptions.index(row, "row", 0, grid.rows.length - 1);

        const slot = grid.at(row, this._column(column));
        return slot === null ? null : grid.cell(slot);
    }

    rows(section = TableOptions.sections.body) {
        return this._rowViews(TableOptions.section(section));
    }

    static _emptyColumn = Object.freeze({});

    _columnOptions(idx) {
        return this._columns[idx] ?? TableSnapshot._emptyColumn;
    }

    _grid(section) {
        return this._grids[TableOptions.section(section)];
    }

    _column(column) {
        if (typeof column === "string") {
            if (!this._ids.has(column)) {
                throw new UtilError("Unknown table column ID", { column });
            }

            return this._ids.get(column);
        }

        return TableOptions.index(column, "column", 0, this.columnCount - 1);
    }

    _rowView(row, section) {
        return {
            section,
            row,
            columnCount: this.columnCount,
            getCell: column => this.getCell(row, column, section)
        };
    }

    *_rowViews(section) {
        const count = this.rowCount(section);

        for (let i = 0; i < count; i++) {
            yield this._rowView(i, section);
        }
    }
}

export default TableSnapshot;
