import TableGrid from "./TableGrid.js";
import TableOptions from "./TableOptions.js";
import TableOutput from "./TableOutput.js";
import TableSelection from "./TableSelection.js";
import TableSnapshot from "./TableSnapshot.js";
import TableStyle from "./TableStyle.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import TypeTester from "../../../util/TypeTester.js";

import UtilError from "../../../errors/UtilError.js";

/** @import TableFormat from "./TableFormat.js" */
/** @import { MonospaceFormat, OutputFormat, OutputOptions, TableOptionsInput, TableRows } from "./TableOptions.js" */

class Table {
    static styles = TableStyle.names;

    static fromRecords(records, columns, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (!Array.isArray(records)) {
            throw new UtilError("Table records must be an array");
        }

        columns = TableOptions.columns(columns);

        if (columns.some(col => typeof col.id === "undefined")) {
            throw new UtilError("Table record columns require IDs");
        }

        const rows = Array.from(records, record => {
            if (!TypeTester.isPlainObject(record)) {
                throw new UtilError("Table record must be a plain object");
            }

            return columns.map(({ id }) => (Object.hasOwn(record, id) ? record[id] : null));
        });

        const defaultHeader = columns.some(col => typeof col.title !== "undefined")
                ? [columns.map(col => col.title)]
                : [],
            header = options.header ?? defaultHeader;

        return this._fromState(this._build(rows, { ...options, header }, columns));
    }

    /**
     * @param {TableRows} [rows]
     * @param {TableOptionsInput} [options]
     */
    constructor(rows = [], options) {
        options = ObjectUtil.guaranteeObject(options);

        const columns = TableOptions.columns(options.columns ?? []);
        this._state = Table._build(rows, options, columns);
    }

    get columnCount() {
        return this._state.columnCount;
    }

    get style() {
        return this._state._presentation.style.value;
    }

    set style(style) {
        this.configure({ style });
    }

    get charset() {
        return this._state._presentation.style.charset;
    }

    rowCount(section) {
        return this._state.rowCount(section);
    }

    getColumn(column) {
        return this._state.getColumn(column);
    }

    getRow(row, section) {
        return this._capture().getRow(row, section);
    }

    getCell(row, column, section) {
        return this._state.getCell(row, column, section);
    }

    rows(section) {
        return this._capture().rows(section);
    }

    setHeader(rows) {
        return this._setRows(rows, TableOptions.sections.header);
    }

    setRows(rows) {
        return this._setRows(rows, TableOptions.sections.body);
    }

    setFooter(rows) {
        return this._setRows(rows, TableOptions.sections.footer);
    }

    addRow(row, section) {
        return this.addRows([row], section);
    }

    addRows(rows, section = TableOptions.sections.body) {
        const grid = this._state._grid(section).writable();
        grid.append(TableOptions.rows(rows));

        return this._setGrid(grid);
    }

    insertRows(idx, rows, section = TableOptions.sections.body) {
        const grid = this._state._grid(section);
        TableOptions.index(idx, "row insertion", 0, grid.rows.length);

        if (idx === grid.rows.length) {
            return this.addRows(rows, section);
        }

        rows = TableOptions.rows(rows);

        if (Util.empty(rows)) {
            return this;
        }

        const crossing = grid.rows[idx].slots.find(slot => slot.row < idx);

        if (crossing) {
            throw new UtilError("Row insertion crosses a span", {
                section,
                row: crossing.row,
                column: crossing.column
            });
        }

        return this._editRows(grid, idx, 0, rows);
    }

    removeRows(idx, count = 1, section = TableOptions.sections.body) {
        const grid = this._state._grid(section);
        TableOptions.index(idx, "row", 0, grid.rows.length - 1);
        TableOptions.index(count, "row removal count", 1, grid.rows.length - idx);

        const end = idx + count;

        for (let i = idx; i < end; i++) {
            const crossing = grid.rows[i].slots.find(slot => slot.row < idx || slot.endRow > end);

            if (crossing) {
                throw new UtilError("Row removal splits a span", {
                    section,
                    row: crossing.row,
                    column: crossing.column
                });
            }
        }

        return this._editRows(grid, idx, count, []);
    }

    setColumns(columns) {
        return this._setColumns(TableOptions.columns(columns));
    }

    setColumn(column, options) {
        column = this._state._column(column);

        const columns = this._columnsThrough(Math.max(column + 1, this._state._columns.length));
        columns[column] = TableOptions.column(options, columns[column]);

        return this._setColumns(columns);
    }

    insertColumns(idx, columns) {
        TableOptions.index(idx, "column insertion", 0, this.columnCount);
        columns = TableOptions.columns(columns);

        return Util.empty(columns) ? this : this._editColumns(idx, 0, columns);
    }

    removeColumns(idx, count = 1) {
        TableOptions.index(idx, "column", 0, this.columnCount - 1);
        TableOptions.index(count, "column removal count", 1, this.columnCount - idx);

        return this._editColumns(idx, count, []);
    }

    setCell(row, column, cell, section = TableOptions.sections.body) {
        const grid = this._state._grid(section);
        TableOptions.index(row, "row", 0, grid.rows.length - 1);

        column = this._state._column(column);

        const slot = grid.at(row, column);

        if (slot !== null && (slot.row !== row || slot.column !== column)) {
            throw new UtilError("Cannot write into a covered table cell", {
                section,
                row: slot.row,
                column: slot.column
            });
        }

        cell = TableOptions.cell(cell);

        if (cell !== null && column + cell.colSpan > this.columnCount) {
            throw new UtilError("Table cell extends beyond the current columns");
        }

        if (cell === null && slot === null) {
            return this;
        }

        if (cell !== null && slot !== null) {
            const sameRows = slot.endRow - row === cell.rowSpan,
                sameCols = slot.end - column === cell.colSpan;

            if (sameRows && sameCols) {
                return this._setGrid(grid.replace(row, slot.idx, { ...cell, column }));
            }
        }

        const rows = grid.rows.slice(),
            cells = rows[row].cells.filter(item => item.column !== column);

        if (cell !== null) {
            cells.push({ ...cell, column });
            cells.sort((a, b) => a.column - b.column);
        }

        rows[row] = { cells, width: rows[row].width };
        return this._setGrid(new TableGrid(section, rows));
    }

    configure(options) {
        const state = this._state,
            presentation = TableOptions.presentation(options, state.rowCount(), state._presentation);

        this._state = new TableSnapshot(state._grids, state._columns, state._ids, presentation);
        return this;
    }

    snapshot() {
        for (const grid of Object.values(this._state._grids)) {
            grid.complete();
        }

        return this._capture();
    }

    clone() {
        return Table._fromState(this._capture());
    }

    select(options) {
        const snapshot = this.snapshot(),
            selected = TableSelection.select(snapshot, options);

        return this._project(selected, snapshot._presentation);
    }

    transpose(options) {
        const snapshot = this.snapshot(),
            transposed = TableSelection.transpose(snapshot, options);

        return this._project(transposed, snapshot._presentation);
    }

    /**
     * @param {OutputFormat|TableFormat} [format]
     * @param {OutputOptions} [options]
     */
    render(format = TableOptions.drawFormat.text, options) {
        return TableOutput.draw(this.snapshot(), format, options);
    }

    /** @param {OutputOptions & {format?: MonospaceFormat}} [options] */
    lines(options) {
        return TableOutput.lines(this.snapshot(), options);
    }

    static _build(rows, options, columns) {
        const header = TableOptions.rows(options.header ?? []),
            body = TableOptions.rows(rows),
            footer = TableOptions.rows(options.footer ?? []);

        const grids = {
            header: new TableGrid(TableOptions.sections.header, header),
            body: new TableGrid(TableOptions.sections.body, body),
            footer: new TableGrid(TableOptions.sections.footer, footer)
        };

        const presentation = TableOptions.presentation(options, body.length);

        return new TableSnapshot(grids, columns, TableOptions.columnIds(columns), presentation);
    }

    static _fromState(state) {
        const table = Object.create(Table.prototype);
        table._state = state;
        return table;
    }

    _capture() {
        for (const grid of Object.values(this._state._grids)) {
            grid.share();
        }

        return this._state;
    }

    _project(state, base) {
        const { grids, columns } = state;

        const ids = TableOptions.columnIds(columns),
            presentation = TableOptions.presentation({ rulesAfter: [] }, grids.body.rows.length, base);

        return Table._fromState(new TableSnapshot(grids, columns, ids, presentation));
    }

    _setRows(rows, section) {
        const grid = new TableGrid(section, TableOptions.rows(rows)),
            rules = section === TableOptions.sections.body ? [] : null;

        return this._setGrid(grid, rules);
    }

    _setGrid(grid, rules = null) {
        const state = this._state,
            grids = { ...state._grids, [grid.section]: grid };

        const presentation =
            rules === null
                ? state._presentation
                : TableOptions.presentation({ rulesAfter: rules }, grids.body.rows.length, state._presentation);

        this._state = new TableSnapshot(grids, state._columns, state._ids, presentation);
        return this;
    }

    _editRows(grid, idx, count, inserts) {
        const end = idx + count,
            inputs = grid.rows.slice(0, idx).concat(inserts, grid.rows.slice(end)),
            candidate = new TableGrid(grid.section, inputs);

        let rules = null;

        if (grid.section === TableOptions.sections.body) {
            rules = this._state._presentation.rulesAfter
                .filter(row => row < idx || row >= end)
                .map(row => (row < idx ? row : row + inserts.length - count))
                .filter(row => row < inputs.length - 1);
        }

        return this._setGrid(candidate, rules);
    }

    _columnsThrough(count) {
        return Array.from({ length: count }, (_, i) => this._state._columns[i] ?? Object.freeze({}));
    }

    _setColumns(columns, grids = this._state._grids) {
        this._state = new TableSnapshot(grids, columns, TableOptions.columnIds(columns), this._state._presentation);
        return this;
    }

    _editColumns(idx, count, inserts) {
        const end = idx + count,
            delta = inserts.length - count;

        const original = this._columnsThrough(this.columnCount),
            columns = original.slice(0, idx).concat(inserts, original.slice(end));

        const grids = Object.fromEntries(
            Object.entries(this._state._grids).map(([section, grid]) => {
                const rows = grid.rows.map((row, i) => {
                    const cells = [];

                    for (const cell of row.cells) {
                        const last = cell.column + cell.colSpan;

                        if (last <= idx) {
                            cells.push(cell);
                        } else if (cell.column >= end) {
                            cells.push({ ...cell, column: cell.column + delta });
                        } else if (cell.column < idx || last > end) {
                            throw new UtilError("Column edit splits a span", { section, row: i, column: cell.column });
                        }
                    }

                    const width = row.width <= idx ? row.width : Math.max(idx, row.width - count) + inserts.length;

                    return { cells, width };
                });

                return [section, new TableGrid(section, rows)];
            })
        );

        return this._setColumns(columns, grids);
    }
}

export default Table;
