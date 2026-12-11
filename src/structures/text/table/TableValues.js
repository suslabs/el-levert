import TypeTester from "../../../util/TypeTester.js";

import UtilError from "../../../errors/UtilError.js";

class TableValues {
    constructor(snapshot, formatValue, project = null) {
        this._snapshot = snapshot;
        this._formatValue = formatValue;
        this._project = project;
    }

    cell(cell, json = false) {
        const col = this._snapshot._columnOptions(cell.column),
            project = col.formatValue ?? this._formatValue;

        return this._value(cell.value, project, cell, json);
    }

    ancillary(value, json = false) {
        return this._value(value, this._formatValue, null, json);
    }

    static _scalar(value) {
        switch (typeof value) {
            case "string":
            case "number":
            case "bigint":
            case "boolean":
                return true;
            default:
                return false;
        }
    }

    static _error(msg, cell) {
        if (cell === null) {
            return new UtilError(msg);
        }

        const { section, row, column } = cell;
        return new UtilError(`${msg} at ${section} row ${row}, column ${column}`);
    }

    _value(value, cb, cell, json) {
        if (value == null) {
            return json ? null : "";
        }

        if (typeof cb === "function" && (!json || !TableValues._scalar(value))) {
            const position = cell === null ? null : { section: cell.section, row: cell.row, column: cell.column };
            value = cb(value, position);
        }

        if (TypeTester.isPromise(value)) {
            throw TableValues._error("Table value projection must be synchronous", cell);
        }

        if (this._project !== null && value != null) {
            value = this._project(value);
        }

        if (value == null) {
            return json ? null : "";
        } else if (!TableValues._scalar(value)) {
            throw TableValues._error("Table value requires a scalar projection", cell);
        } else if (!json || typeof value === "bigint") {
            return String(value);
        } else if (typeof value === "number" && !Number.isFinite(value)) {
            throw TableValues._error("Invalid nonfinite JSON table value", cell);
        }

        return value;
    }
}

export default TableValues;
