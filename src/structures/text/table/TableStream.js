import { Writable } from "node:stream";

import Table from "./Table.js";
import TableCanvas from "./TableCanvas.js";
import TableGrid from "./TableGrid.js";
import TableLayout from "./TableLayout.js";
import TableOptions from "./TableOptions.js";
import TableSnapshot from "./TableSnapshot.js";
import TableValues from "./TableValues.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

import UtilError from "../../../errors/UtilError.js";

/** @import { MonospaceFormat, TableOptionsInput, TableRows, ValueFormatter } from "./TableOptions.js" */

class TableStream {
    /**
     * @param {Writable} writable
     * @param {TableOptionsInput & {format?: MonospaceFormat, formatValue?: ValueFormatter}} options
     */
    static open(writable, options) {
        if (!(writable instanceof Writable) || !writable.writable) {
            throw new UtilError("Table stream requires an open writable");
        }

        options = ObjectUtil.guaranteeObject(options);

        const draw = TableOptions.draw(options);

        const snapshot = new Table([], options).snapshot(),
            columns = snapshot._columns;

        const missingWidth = columns.some(col => typeof col.width === "undefined"),
            extraColumns = snapshot.columnCount !== columns.length;

        if (Util.empty(columns) || missingWidth || extraColumns) {
            throw new UtilError("Table streaming requires fixed column widths");
        }

        return new TableStream(writable, snapshot, draw);
    }

    constructor(writable, snapshot, draw) {
        const { format, formatValue } = draw;

        this._writable = writable;
        this._formatValue = formatValue;
        this._ansi = format === TableOptions.drawFormat.ansi;

        const { _columns, _ids, _presentation } = snapshot,
            options = Object.freeze({ ..._presentation, caption: null, notes: TableOptions._emptyArray });

        const header = new TableGrid(TableOptions.sections.header, []),
            body = new TableGrid(TableOptions.sections.body, []),
            footer = new TableGrid(TableOptions.sections.footer, []);

        this._body = new TableSnapshot({ header, body, footer }, _columns, _ids, options);
        this._bookends = this._canvas(snapshot);

        this._edge = null;
        this._count = 0;
        this._started = false;

        this._tail = Promise.resolve();
        this._end = null;
        this._error = null;
        this._rejectWrite = null;

        this._onError = err => this._fail(err);
        this._onClose = () => this._fail(new UtilError("Table writable closed during streaming"));
        this._onFinish = () => this._fail(new UtilError("Table writable ended during streaming"));

        writable.on("error", this._onError);
        writable.once("close", this._onClose);
        writable.once("finish", this._onFinish);
    }

    /** @param {TableRows} rows */
    writeRows(rows) {
        if (this._error !== null) {
            return Promise.reject(this._error);
        } else if (this._end !== null) {
            return Promise.reject(new UtilError("Table stream is finished"));
        }

        let body;

        try {
            body = new TableGrid(TableOptions.sections.body, TableOptions.rows(rows));
            body.complete();

            if (body.width > this._body.columnCount) {
                throw new UtilError("Table batch exceeds fixed column count");
            }
        } catch (err) {
            return Promise.reject(err);
        }

        return this._queue(async () => {
            if (Util.empty(body.rows)) {
                return;
            }

            const { _grids, _columns, _ids, _presentation } = this._body;

            const snapshot = new TableSnapshot({ ..._grids, body }, _columns, _ids, _presentation),
                canvas = this._canvas(snapshot, this._count);

            await this._start();
            await this._writeLines(canvas.section(TableOptions.sections.body, this._edge));

            this._edge = canvas.end(TableOptions.sections.body);
            this._count += body.rows.length;
        });
    }

    finish() {
        this._end ??= this._queue(async () => {
            const canvas = this._bookends;

            await this._start();

            if (canvas.hasRows(TableOptions.sections.footer)) {
                await this._writeLines(canvas.section(TableOptions.sections.footer, this._edge));
                this._edge = canvas.end(TableOptions.sections.footer);
            }

            const bottom = canvas.finish(this._edge);

            if (bottom !== null) {
                await this._write(bottom);
            }

            await this._writeLines(canvas.notes());
            this._detach();
        });

        return this._end;
    }

    _canvas(snapshot, offset = 0) {
        const values = new TableValues(snapshot, this._formatValue);
        return new TableCanvas(new TableLayout(snapshot, values, true, offset), this._ansi);
    }

    _queue(cb) {
        const run = this._tail.then(() => {
            if (this._error !== null) {
                throw this._error;
            }

            return cb();
        });

        this._tail = run.catch(() => {});
        return run;
    }

    async _start() {
        if (this._started) {
            return;
        }

        const canvas = this._bookends;
        await this._writeLines(canvas.caption());

        if (canvas.hasRows(TableOptions.sections.header)) {
            await this._writeLines(canvas.section(TableOptions.sections.header, null));
            this._edge = canvas.end(TableOptions.sections.header);
        }

        this._started = true;
    }

    async _writeLines(lines) {
        for (const line of lines) {
            await this._write(line);
        }
    }

    _write(line) {
        if (this._error !== null) {
            return Promise.reject(this._error);
        }

        const writable = this._writable;

        return new Promise((resolve, reject) => {
            let written = false,
                drained = false;

            const cleanup = () => {
                writable.off("drain", onDrain);
                this._rejectWrite = null;
            };
            const finish = () => {
                if (written && drained) {
                    cleanup();
                    resolve();
                }
            };
            const onDrain = () => {
                drained = true;
                finish();
            };

            this._rejectWrite = err => {
                cleanup();
                reject(err);
            };

            writable.once("drain", onDrain);

            try {
                drained =
                    writable.write(line + "\n", err => {
                        if (err != null) {
                            this._error ??= err;
                            this._rejectWrite?.(this._error);
                            return;
                        }

                        written = true;
                        finish();
                    }) || drained;
                finish();
            } catch (err) {
                this._fail(err);
            }
        });
    }

    _fail(err) {
        this._error ??= err;
        this._rejectWrite?.(this._error);
        this._detach();
    }

    _detach() {
        const writable = this._writable;
        writable.off("error", this._onError);
        writable.off("close", this._onClose);
        writable.off("finish", this._onFinish);
    }
}

export default TableStream;
