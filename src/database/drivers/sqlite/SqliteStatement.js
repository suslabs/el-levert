import SqliteResult from "./SqliteResult.js";

import { ConnectionEvents } from "./ConnectionEvents.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";

import DatabaseError from "../../../errors/DatabaseError.js";

class SqliteStatement {
    constructor(conn, sql, defaultParam = [], rawSt, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.sql = sql;
        this.defaultParam = defaultParam;

        this.finalized = false;
        this._finalizing = null;
        this._safeIntegers = null;

        this._conn = conn;
        this._rawSt = rawSt;
        this._template = options.template ?? null;
    }

    bind(...param) {
        return new Promise((resolve, reject) => {
            if (!this._checkFinalizedAsync(resolve, reject)) {
                return;
            }

            try {
                this._rawSt.bind(...param, err => {
                    if (this._throwErrorAsync(resolve, reject, err)) {
                        return;
                    }

                    this.defaultParam = param;
                    resolve();
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    safeIntegers(enabled = true) {
        if (!this._checkFinalizedSync()) {
            return;
        }

        try {
            this._rawSt.safeIntegers(enabled);
            this._safeIntegers = enabled;

            return this;
        } catch (err) {
            return this._throwErrorSync(err);
        }
    }

    finalize() {
        if (this._finalizing !== null) {
            return this._finalizing;
        }

        const promise = new Promise((resolve, reject) => {
            if (
                !this._checkFinalizedAsync(
                    resolve,
                    reject,
                    false,
                    `Cannot finalize statement. ${SqliteStatement._stFinalizedMsg}`
                )
            ) {
                return;
            }

            const rawSt = this._rawSt;

            this.finalized = true;
            this._rawSt = null;
            this._template?._removeStatement(this._conn, this);
            this._conn.statements.delete(this);

            try {
                rawSt.finalize(err => {
                    if (this._throwErrorAsync(resolve, reject, err)) {
                        return;
                    }

                    resolve();
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });

        this._finalizing = promise;
        return promise;
    }

    reset() {
        return new Promise((resolve, reject) => {
            if (!this._checkFinalizedAsync(resolve, reject)) {
                return;
            }

            try {
                this._rawSt.reset(err => {
                    if (this._throwErrorAsync(resolve, reject, err)) {
                        return;
                    }

                    resolve();
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    run(...param) {
        return this._executeStatement("run", param, (_data, st) => new SqliteResult(undefined, st));
    }

    get(...param) {
        return this._executeStatement("get", param, (row, st) => new SqliteResult(row, st));
    }

    all(...param) {
        return this._executeStatement("all", param, (rows, st) => new SqliteResult(rows, st));
    }

    each(...param) {
        return new Promise((resolve, reject) => {
            if (!this._checkFinalizedAsync(resolve, reject)) {
                return;
            }

            let params, callback;

            try {
                ({ params, callback } = this._conn._extractEachArgs(param));
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
                return;
            }

            const rawSt = this._rawSt,
                args = Util.empty(params) ? this.defaultParam : params;

            try {
                rawSt.each(...args, callback, (err, nrows) => {
                    if (this._errorRollbackAsync(resolve, reject, err)) {
                        return;
                    }

                    this._resetAfterExecution(rawSt, new SqliteResult(nrows, rawSt), resolve, reject);
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    static _stFinalizedMsg = "The statement is finalized";
    static _stNotFinalizedMsg = "The statement is not finalized";

    _checkFinalized(expected = false, msg) {
        if (this.finalized === expected) {
            return true;
        }

        const defaultMsg = expected ? SqliteStatement._stNotFinalizedMsg : SqliteStatement._stFinalizedMsg;
        return new DatabaseError(msg ?? defaultMsg);
    }

    _checkFinalizedSync(expected, msg) {
        return DatabaseUtil.checkSync(
            this._conn,
            ConnectionEvents.promiseError,
            this._conn.throwErrors,
            this._checkFinalized(expected, msg)
        );
    }

    _checkFinalizedAsync(resolve, reject, expected, msg) {
        return DatabaseUtil.checkAsync(
            this._conn,
            ConnectionEvents.promiseError,
            this._conn.throwErrors,
            resolve,
            reject,
            this._checkFinalized(expected, msg)
        );
    }

    _resetAfterExecution(rawSt, result, resolve, reject) {
        if (this.finalized || this._rawSt === null) {
            resolve(result);
            return;
        }

        rawSt.reset(err => {
            if (this._throwErrorAsync(resolve, reject, err)) {
                return;
            }

            resolve(result);
        });
    }

    _executeStatement(method, param, callback) {
        return new Promise((resolve, reject) => {
            if (!this._checkFinalizedAsync(resolve, reject)) {
                return;
            }

            const rawSt = this._rawSt,
                args = Util.empty(param) ? this.defaultParam : param;

            try {
                rawSt[method](...args, (err, data) => {
                    if (this._errorRollbackAsync(resolve, reject, err)) {
                        return;
                    }

                    this._resetAfterExecution(rawSt, callback(data, rawSt), resolve, reject);
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    _throwErrorSync(...args) {
        return this._conn._throwErrorSync(...args);
    }

    _throwErrorAsync(...args) {
        return this._conn._throwErrorAsync(...args);
    }

    _errorRollbackAsync(...args) {
        return this._conn._errorRollbackAsync(...args);
    }
}

export default SqliteStatement;
