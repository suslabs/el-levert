import StatementRegistry from "../common/StatementRegistry.js";

import { DatabaseEvents } from "./DatabaseEvents.js";

import DatabaseUtil from "../../../util/database/DatabaseUtil.js";

import DatabaseError from "../../../errors/DatabaseError.js";

class SqliteStatementContainer {
    constructor(db, sql, defaultParam = []) {
        this.sql = sql;
        this.defaultParam = defaultParam;

        this.finalized = false;
        this._finalizing = null;
        this._safeIntegers = null;

        this._db = db;
        this._statements = new StatementRegistry();
        this._pendingBinds = new Map();
    }

    async bind(...param) {
        if (
            !(await this._checkFinalizedPromise(
                false,
                `Cannot bind statement. ${SqliteStatementContainer._stFinalizedMsg}`
            ))
        ) {
            return;
        }

        for (const st of this._getStatements()) {
            await st.bind(...param);
        }

        this.defaultParam = param;
    }

    safeIntegers(enabled = true) {
        if (!this._checkFinalizedSync()) {
            return;
        }

        this._safeIntegers = enabled;

        for (const st of this._getStatements()) {
            st.safeIntegers(enabled);
        }

        return this;
    }

    finalize() {
        if (this._finalizing !== null) {
            return this._finalizing;
        }

        const promise = this._finalizeInternal();
        this._finalizing = promise;

        return promise;
    }

    async reset() {
        if (!(await this._checkFinalizedPromise())) {
            return;
        }

        for (const st of this._getStatements()) {
            await st.reset();
        }
    }

    async run(...param) {
        return await this._useStatement(st => st.run(...param));
    }

    async get(...param) {
        return await this._useStatement(st => st.get(...param));
    }

    async all(...param) {
        return await this._useStatement(st => st.all(...param));
    }

    async each(...param) {
        return await this._useStatement(st => st.each(...param));
    }

    async bindToConnection(conn) {
        if (!(await this._checkFinalizedPromise())) {
            return;
        }

        const existing = this._statements.get(conn);

        if (typeof existing !== "undefined" && !existing.finalized) {
            return existing;
        }

        const pending = this._pendingBinds.get(conn);

        if (typeof pending !== "undefined") {
            return await pending;
        }

        const bindPromise = this._prepareForConnection(conn);
        this._pendingBinds.set(conn, bindPromise);

        try {
            return await bindPromise;
        } finally {
            if (this._pendingBinds.get(conn) === bindPromise) {
                this._pendingBinds.delete(conn);
            }
        }
    }

    static _stFinalizedMsg = "The statement is finalized";
    static _stNotFinalizedMsg = "The statement is not finalized";

    async _finalizeInternal() {
        if (
            !(await this._checkFinalizedPromise(
                false,
                `Cannot finalize statement. ${SqliteStatementContainer._stFinalizedMsg}`
            ))
        ) {
            return;
        }

        this.finalized = true;

        this._pendingBinds.clear();
        this._db.statements.delete(this);
        this._pruneStatements();

        try {
            await this._statements.finalizeAll();
        } catch (err) {
            return await this._db._throwErrorPromise(err);
        }
    }

    async _prepareForConnection(conn) {
        const paramSnapshot = this.defaultParam,
            st = await conn.prepareTemplate(this.sql, paramSnapshot, this);

        if (typeof st === "undefined") {
            return;
        }

        if (this.finalized) {
            await st.finalize().catch(() => {});
            return;
        }

        if (this.defaultParam !== paramSnapshot) {
            await st.bind(...this.defaultParam);
        }

        if (this._safeIntegers !== null) {
            st.safeIntegers(this._safeIntegers);
        }

        this._statements.set(conn, st);
        return st;
    }

    _removeStatement(conn, st) {
        this._statements.delete(conn, st);
    }

    _checkFinalized(expected = false, msg) {
        if (this.finalized === expected) {
            return true;
        }

        const defaultMsg = expected
            ? SqliteStatementContainer._stNotFinalizedMsg
            : SqliteStatementContainer._stFinalizedMsg;

        return new DatabaseError(msg ?? defaultMsg);
    }

    _checkFinalizedSync(expected, msg) {
        return DatabaseUtil.checkSync(
            this._db,
            DatabaseEvents.promiseError,
            this._db.throwErrors,
            this._checkFinalized(expected, msg)
        );
    }

    async _checkFinalizedPromise(expected, msg) {
        return await DatabaseUtil.checkPromise(
            this._db,
            DatabaseEvents.promiseError,
            this._db.throwErrors,
            this._checkFinalized(expected, msg)
        );
    }

    _pruneStatements() {
        for (const [conn, st] of this._statements.entries()) {
            if (st.finalized || conn.db === null) {
                this._statements.delete(conn);
            }
        }
    }

    _getStatements() {
        this._pruneStatements();
        return Array.from(this._statements.values());
    }

    async _useStatement(callback) {
        return await this._db._useStatementContainer(this, callback);
    }
}

export default SqliteStatementContainer;
