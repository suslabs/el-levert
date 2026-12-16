import TableGrid from "./TableGrid.js";
import TableOptions from "./TableOptions.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

import UtilError from "../../../errors/UtilError.js";

class TableSelection {
    static select(snapshot, options) {
        options = ObjectUtil.guaranteeObject(options);

        const { columns, filter, sort } = options,
            offset = TableOptions.index(options.offset ?? 0, "selection offset"),
            limit = TableOptions.index(options.limit ?? Number.MAX_SAFE_INTEGER, "selection limit");

        const keys =
            typeof columns === "undefined"
                ? Array.from({ length: snapshot.columnCount }, (_, i) => i)
                : TableSelection._columns(snapshot, columns);

        const positions = new Map(keys.map((col, i) => [col, i]));

        const body = TableSelection._body(snapshot, filter, sort, offset, limit);

        const grids = Object.fromEntries(
            TableOptions.sections.map(section => {
                const rows = section === "body" ? body : snapshot._grid(section).rows;

                const mapped = rows.map(row => {
                    const cells = [];

                    for (const cell of row.cells) {
                        const first = positions.get(cell.column);

                        let retained = 0;

                        for (let i = 0; i < cell.colSpan; i++) {
                            const dest = positions.get(cell.column + i);

                            if (typeof dest !== "undefined") {
                                if (typeof first === "undefined" || dest !== first + i) {
                                    throw new UtilError("Table selection splits or reorders a column span");
                                }

                                retained++;
                            }
                        }

                        if (retained === cell.colSpan) {
                            cells.push({ ...cell, column: first });
                        } else if (retained > 0) {
                            throw new UtilError("Table selection splits a column span");
                        }
                    }

                    cells.sort((a, b) => a.column - b.column);
                    return { cells, width: 0 };
                });

                return [section, new TableGrid(section, mapped)];
            })
        );

        return { grids, columns: keys.map(key => snapshot.getColumn(key)) };
    }

    static transpose(snapshot, options) {
        options = ObjectUtil.guaranteeObject(options);

        const hasSections = snapshot.rowCount("header") > 0 || snapshot.rowCount("footer") > 0;

        let sections = options.sections;

        if (sections == null && !hasSections) {
            sections = "body";
        }

        if (sections !== "body" && sections !== "all") {
            throw new UtilError("Table transpose requires sections to be body or all");
        }

        const sources = sections === "all" ? TableOptions.sections : ["body"];

        const rows = Array.from({ length: snapshot.columnCount }, () => ({ cells: [], width: 0 }));

        let next = 0;

        for (const section of sources) {
            for (const row of snapshot._grid(section).rows) {
                for (const { column, rowSpan, colSpan, ...cell } of row.cells) {
                    rows[column].cells.push({ ...cell, column: next, rowSpan: colSpan, colSpan: rowSpan });
                }

                next++;
            }
        }

        const grids = {
            header: new TableGrid("header", []),
            body: new TableGrid("body", rows),
            footer: new TableGrid("footer", [])
        };

        return { grids, columns: Array.from({ length: next }, () => ({})) };
    }

    static _columns(snapshot, columns) {
        if (!Array.isArray(columns)) {
            throw new UtilError("Table selection columns must be an array");
        }

        const keys = Array.from(columns, col => snapshot._column(col));

        if (ArrayUtil.hasDuplicates(keys)) {
            throw new UtilError("Duplicate table selection column");
        }

        return keys;
    }

    static _body(snapshot, filter, sort, offset, limit) {
        const grid = snapshot._grid("body");

        if (typeof filter !== "undefined" && typeof filter !== "function") {
            throw new UtilError("Invalid table row filter");
        } else if (typeof sort !== "undefined" && typeof sort !== "function") {
            throw new UtilError("Invalid table row comparator");
        }

        const groups = [];

        for (let i = 0; i < grid.rows.length; ) {
            const start = i;

            let end = grid.rows[i].endRow;

            while (++i < end) {
                end = Math.max(end, grid.rows[i].endRow);
            }

            if (typeof filter === "function") {
                let keep = 0;

                for (let j = start; j < end; j++) {
                    keep += Number(Boolean(filter(snapshot.getRow(j))));
                }

                if (keep === 0) {
                    continue;
                } else if (keep !== end - start) {
                    throw new UtilError("Table filter splits a row span");
                }
            }

            groups.push({ start, end });
        }

        if (typeof sort === "function" && !Util.empty(groups)) {
            groups.sort((a, b) => sort(snapshot.getRow(a.start), snapshot.getRow(b.start)));
        }

        const rows = [],
            stop = Math.min(Number.MAX_SAFE_INTEGER, offset + limit);

        let i = 0;

        for (const { start, end } of groups) {
            const next = i + end - start;

            if ((offset > i && offset < next) || (stop > i && stop < next)) {
                throw new UtilError("Table slice splits a row span");
            }

            if (i >= offset && next <= stop) {
                for (let j = start; j < end; j++) {
                    rows.push(grid.rows[j]);
                }
            }

            i = next;
        }

        return rows;
    }
}

export default TableSelection;
