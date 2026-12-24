import UtilError from "../../../errors/UtilError.js";

class TableGrid {
    constructor(section, rows, prev = null) {
        this.section = section;
        this.width = prev?.width ?? 0;
        this.endRow = prev?.endRow ?? 0;

        this.rows = prev === null ? [] : prev.rows.slice();
        this._shared = false;

        this.append(rows);
    }

    share() {
        this._shared = true;
        return this;
    }

    writable() {
        return this._shared ? new TableGrid(this.section, [], this) : this;
    }

    append(rows) {
        const start = this.rows.length,
            added = [];

        let width = this.width,
            endRow = this.endRow;

        let prev = this.rows[start - 1];

        for (const input of rows) {
            const row = start + added.length,
                placed = this._place(input, row, prev);

            width = Math.max(width, placed.width);
            endRow = Math.max(endRow, placed.endRow);

            added.push(placed);
            prev = placed;
        }

        for (const row of added) {
            this.rows.push(row);
        }

        this.width = width;
        this.endRow = endRow;
    }

    complete() {
        if (this.endRow <= this.rows.length) {
            return;
        }

        const last = this.rows[this.rows.length - 1],
            anchor = last.slots.find(slot => slot.endRow > this.rows.length);

        throw new UtilError("Unfinished table row span", {
            section: this.section,
            row: anchor.row,
            column: anchor.column,
            endRow: anchor.endRow
        });
    }

    at(row, column) {
        const slots = this.rows[row].slots;

        let lo = 0,
            hi = slots.length;

        while (lo < hi) {
            const i = Math.floor((lo + hi) / 2),
                slot = slots[i];

            if (column < slot.column) {
                hi = i;
            } else if (column >= slot.end) {
                lo = i + 1;
            } else {
                return slot;
            }
        }

        return null;
    }

    cell(slot) {
        const { row, column, idx } = slot;

        const { value, rowSpan, colSpan, options } = this.rows[row].cells[idx];

        return { section: this.section, row, column, value, rowSpan, colSpan, options };
    }

    replace(row, idx, cell) {
        const grid = this.writable();

        const original = grid.rows[row],
            cells = original.cells.slice();

        cells[idx] = cell;
        grid.rows[row] = { ...original, cells };

        return grid;
    }

    _place(input, row, prev) {
        const active = prev?.slots.filter(slot => slot.endRow > row) ?? [];

        const cells = [],
            anchors = [],
            slots = [];

        let column = 0,
            width = input.width;

        let i = 0,
            endRow = row + 1;

        for (const cell of input.cells) {
            const pinned = cell?.column;

            if (typeof pinned !== "undefined") {
                if (pinned < column) {
                    throw new UtilError("Overlapping table cells", { section: this.section, row, column: pinned });
                }

                column = pinned;

                while (i < active.length && active[i].end <= column) {
                    slots.push(active[i++]);
                }
            } else {
                while (i < active.length && active[i].column <= column) {
                    column = Math.max(column, active[i].end);
                    slots.push(active[i++]);
                }
            }

            if (cell === null) {
                column++;
                continue;
            }

            const end = column + cell.colSpan,
                bottom = row + cell.rowSpan;

            if (
                !Number.isSafeInteger(end) ||
                !Number.isSafeInteger(bottom) ||
                (i < active.length && active[i].column < end)
            ) {
                throw new UtilError("Invalid or overlapping table cell span", { section: this.section, row, column });
            }

            const idx = cells.length,
                anchor = { row, column, idx, end, endRow: bottom };

            cells.push({ ...cell, column });
            anchors.push(anchor);
            slots.push(anchor);

            column = end;
            endRow = Math.max(endRow, bottom);
        }

        for (; i < active.length; i++) {
            slots.push(active[i]);
        }

        // An inherited span participates in this row without adding a cell to it.
        width = Math.max(width, column);

        return { cells, anchors, slots, width, endRow };
    }
}

export default TableGrid;
