import fs from "node:fs/promises";
import path from "node:path";
import EventEmitter from "node:events";

import sqlite from "sqlite3";

import StatementRegistry from "../common/StatementRegistry.js";

import SqliteResult from "./SqliteResult.js";
import SqliteStatement from "./SqliteStatement.js";

import { ConnectionEvents } from "./ConnectionEvents.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";
import RegexUtil from "../../../util/misc/RegexUtil.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";

import DatabaseError from "../../../errors/DatabaseError.js";

class SqliteConnection extends EventEmitter {
    static transactionSql = Object.freeze({
        deferred: "BEGIN DEFERRED TRANSACTION;",
        immediate: "BEGIN IMMEDIATE TRANSACTION;",
        exclusive: "BEGIN EXCLUSIVE TRANSACTION;",
        createSavepoint: "SAVEPOINT {{name}};",
        releaseSavepoint: "RELEASE SAVEPOINT {{name}};",
        rollbackToSavepoint: "ROLLBACK TRANSACTION TO SAVEPOINT {{name}};"
    });

    static pragmaSql = Object.freeze({
        run: "PRAGMA {{pragma}};",
        tableInfo: "table_info({{tableName}})",
        tableXInfo: "table_xinfo({{tableName}})",
        foreignKeyList: "foreign_key_list({{tableName}})",
        indexList: "index_list({{tableName}})",
        indexInfo: "index_info({{indexName}})",
        enableForeignKeys: "foreign_keys=ON",
        enableWALMode: "journal_mode=WAL",
        disableWALMode: "journal_mode=DELETE"
    });

    static schemaSql = Object.freeze({
        tableExists: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = $name;"
    });

    static commitSql = "COMMIT TRANSACTION;";
    static rollbackSql = "ROLLBACK TRANSACTION;";

    static vacuumSql = "VACUUM;";

    constructor(config, db = null) {
        super();

        config = ObjectUtil.guaranteeObject(config);
        this.config = config;

        this._setConfig(config);
        this._setDatabase(db);

        this.inTransaction = false;
        this.statements = new StatementRegistry();

        this._released = false;
        this._opening = null;
        this._closing = null;
        this._savepointId = 0;

        this._loadedExtensions = new Set();
        this._registeredFunctions = new Set();

        this._eventId = DatabaseUtil.getEventId();
        this.eventName = `${this.eventPrefix}:${this._eventId}`;
    }

    open() {
        if (this._opening !== null) {
            return this._opening;
        }

        const promise = this._openInternal();
        this._opening = promise;

        return promise.finally(() => {
            if (this._opening === promise) {
                this._opening = null;
            }
        });
    }

    close() {
        if (this._closing !== null) {
            return this._closing;
        }

        const promise = new Promise((resolve, reject) => {
            if (!this._checkOpenAsync(resolve, reject, true, "Cannot close connection. The database is not open")) {
                return;
            }

            this.statements
                .finalizeAll()
                .then(() => {
                    const db = this.db;

                    if (db === null) {
                        resolve();
                        return;
                    }

                    db.close(err => {
                        if (this._throwErrorAsync(resolve, reject, err)) {
                            return;
                        }

                        this._deleteDatabase();
                        resolve();
                    });
                })
                .catch(err => this._throwErrorAsync(resolve, reject, err));
        });

        this._closing = promise;

        return promise.finally(() => {
            if (this._closing === promise) {
                this._closing = null;
            }
        });
    }

    configure(...args) {
        if (!this._checkOpenSync()) {
            return;
        }

        try {
            this.db.configure(...args);
            return this;
        } catch (err) {
            return this._throwErrorSync(err);
        }
    }

    run(sql, ...param) {
        return this._executeSql("run", sql, param, function () {
            return new SqliteResult(undefined, this);
        });
    }

    get(sql, ...param) {
        return this._executeSql("get", sql, param, function (_err, row) {
            return new SqliteResult(row, this);
        });
    }

    all(sql, ...param) {
        return this._executeSql("all", sql, param, function (_err, rows) {
            return new SqliteResult(rows, this);
        });
    }

    each(sql, ...args) {
        return new Promise((resolve, reject) => {
            if (!this._checkOpenAsync(resolve, reject)) {
                return;
            }

            let params, callback;

            try {
                ({ params, callback } = this._extractEachArgs(args));
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
                return;
            }

            const _this = this;

            try {
                this.db.each(sql, ...params, callback, function (err, nrows) {
                    if (_this._errorRollbackAsync(resolve, reject, err)) {
                        return;
                    }

                    resolve(new SqliteResult(nrows, this));
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    exec(sql) {
        return new Promise((resolve, reject) => {
            if (!this._checkOpenAsync(resolve, reject)) {
                return;
            }

            try {
                this.db.exec(sql, err => {
                    if (this._errorRollbackAsync(resolve, reject, err)) {
                        return;
                    }

                    resolve(this);
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    prepare(sql, ...param) {
        return this._prepareStatement(sql, param);
    }

    prepareTemplate(sql, defaultParam = [], template = null) {
        return this._prepareStatement(sql, defaultParam, template);
    }

    async loadExtension(extensionPath) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            return await this._loadExtensionRaw(extensionPath);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    createFunction(name, callback, argc = -1, deterministic = false) {
        if (!this._checkOpenSync()) {
            return;
        }

        try {
            this.db.createFunction(name, callback, argc, deterministic);
            this._registeredFunctions.add(`${name}:${argc}`);
            return this;
        } catch (err) {
            return this._throwErrorSync(err);
        }
    }

    defaultSafeIntegers(enabled = true) {
        if (!this._checkOpenSync()) {
            return;
        }

        try {
            this.db.defaultSafeIntegers(enabled);
            this.safeIntegers = enabled;
            return this;
        } catch (err) {
            return this._throwErrorSync(err);
        }
    }

    async pragma(pragma, options) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            return await this._pragmaRaw(pragma, options);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    tableInfo(table) {
        return this._identifierPragma(SqliteConnection.pragmaSql.tableInfo, "tableName", table, "Table name");
    }

    tableXInfo(table) {
        return this._identifierPragma(SqliteConnection.pragmaSql.tableXInfo, "tableName", table, "Table name");
    }

    foreignKeyList(table) {
        return this._identifierPragma(SqliteConnection.pragmaSql.foreignKeyList, "tableName", table, "Table name");
    }

    indexList(table) {
        return this._identifierPragma(SqliteConnection.pragmaSql.indexList, "tableName", table, "Table name");
    }

    indexInfo(index) {
        return this._identifierPragma(SqliteConnection.pragmaSql.indexInfo, "indexName", index, "Index name");
    }

    async tableExists(table) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            const row = await this._queryRaw("get", SqliteConnection.schemaSql.tableExists, [{ $name: table }]);
            return typeof row._data !== "undefined";
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async tableSchema(table) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            return await this._tableSchemaRaw(table);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async tableDetails(table) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            const [existsRow, schema, foreignKeys, indexes] = await Promise.all([
                this._queryRaw("get", SqliteConnection.schemaSql.tableExists, [{ $name: table }]),
                this._tableSchemaRaw(table),
                this._identifierPragmaRaw(SqliteConnection.pragmaSql.foreignKeyList, "tableName", table, "Table name"),
                this._identifierPragmaRaw(SqliteConnection.pragmaSql.indexList, "tableName", table, "Table name")
            ]);

            const indexColumns = new Map(
                await Promise.all(
                    indexes.map(async index => [
                        index.name,
                        await this._identifierPragmaRaw(
                            SqliteConnection.pragmaSql.indexInfo,
                            "indexName",
                            index.name,
                            "Index name"
                        )
                    ])
                )
            );

            return {
                exists: typeof existsRow._data !== "undefined",
                ...schema,
                foreignKeys,
                indexes,
                indexColumns
            };
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async enableWALMode() {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            await this._pragmaRaw(SqliteConnection.pragmaSql.enableWALMode);
            this.WALMode = true;

            return this;
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async disableWALMode() {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            await this._pragmaRaw(SqliteConnection.pragmaSql.disableWALMode);
            this.WALMode = false;

            return this;
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    interrupt() {
        if (!this._checkOpenSync()) {
            return;
        }

        try {
            this.db.interrupt();
            return this;
        } catch (err) {
            return this._throwErrorSync(err);
        }
    }

    async vacuum() {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            await this._execRaw(SqliteConnection.vacuumSql);
            return this;
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async beginTransaction(mode = this.transactionMode) {
        if (!(await this._checkOpenPromise()) || this.inTransaction) {
            return;
        }

        try {
            await this._beginTransactionRaw(mode);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async commit() {
        if (!(await this._checkOpenPromise()) || !this.inTransaction) {
            return;
        }

        try {
            await this._commitRaw();
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async rollback() {
        if (!(await this._checkOpenPromise()) || !this.inTransaction) {
            return;
        }

        try {
            await this._rollbackRaw();
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    createSavepoint(name) {
        return this._runSavepoint(SqliteConnection.transactionSql.createSavepoint, name);
    }

    releaseSavepoint(name) {
        return this._runSavepoint(SqliteConnection.transactionSql.releaseSavepoint, name);
    }

    rollbackToSavepoint(name) {
        return this._runSavepoint(SqliteConnection.transactionSql.rollbackToSavepoint, name);
    }

    nextSavepointName() {
        this._savepointId++;
        return `el_sqlite_sp_${this._savepointId}`;
    }

    async backup(destination, options) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        options = ObjectUtil.guaranteeObject(options);
        destination = path.resolve(destination);

        const attached = options.attached ?? "main",
            progress = options.progress ?? null;

        const initialPages = Number.isInteger(options.pages) ? Math.max(1, options.pages) : 100,
            retryErrors = Array.isArray(options.retryErrors) ? options.retryErrors : null;

        try {
            await fs.mkdir(path.dirname(destination), {
                recursive: true
            });
        } catch (err) {
            return await this._throwErrorPromise(err);
        }

        const backup = await new Promise((resolve, reject) => {
            let backupHandle = null;

            try {
                backupHandle = this.db.backup(destination, "main", attached, true, err => {
                    if (this._throwErrorAsync(resolve, reject, err, null)) {
                        return;
                    }

                    resolve(backupHandle);
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err, null);
            }
        });

        if (backup === null) {
            return;
        }

        if (retryErrors !== null) {
            backup.retryErrors = retryErrors;
        }

        let pages = initialPages,
            finished = false;

        try {
            while (!backup.completed && !backup.failed) {
                const stepped = await this._stepBackup(backup, pages);

                if (!stepped) {
                    return;
                }

                if (typeof progress === "function") {
                    try {
                        const nextPages = progress({
                            totalPages: backup.pageCount,
                            remainingPages: backup.remaining
                        });

                        if (Number.isFinite(nextPages)) {
                            pages = Math.max(1, Math.round(nextPages));
                        }
                    } catch (err) {
                        return await this._throwErrorPromise(err);
                    }
                }
            }

            finished = true;
            return await this._finishBackup(backup);
        } finally {
            if (!finished) {
                await this._finishBackup(backup).catch(() => {});
            }
        }
    }

    async _openInternal() {
        if (!(await this._checkOpenPromise(false, "Cannot open connection. The database is already open"))) {
            return;
        }

        try {
            return await this._openRaw();
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async _openRaw() {
        const db = await new Promise((resolve, reject) => {
            try {
                const handle = new sqlite.Database(this.filename, this.mode, err => {
                    if (err) {
                        reject(DatabaseUtil.wrapError(err));
                        return;
                    }

                    resolve(handle);
                });
            } catch (err) {
                reject(DatabaseUtil.wrapError(err));
            }
        });

        this._setDatabase(db);

        try {
            return await this._bootstrap();
        } catch (err) {
            await this.close().catch(() => {});
            throw DatabaseUtil.wrapError(err);
        }
    }

    _execRaw(sql) {
        return new Promise((resolve, reject) => {
            if (this.db === null) {
                reject(new DatabaseError("The database is not open"));
                return;
            }

            try {
                this.db.exec(sql, err => {
                    if (err) {
                        reject(DatabaseUtil.wrapError(err));
                        return;
                    }

                    resolve(this);
                });
            } catch (err) {
                reject(DatabaseUtil.wrapError(err));
            }
        });
    }

    _queryRaw(method, sql, param = []) {
        return new Promise((resolve, reject) => {
            if (this.db === null) {
                reject(new DatabaseError("The database is not open"));
                return;
            }

            try {
                this.db[method](sql, ...param, function (err, data) {
                    if (err) {
                        reject(DatabaseUtil.wrapError(err));
                        return;
                    }

                    resolve(new SqliteResult(method === "run" ? undefined : data, this));
                });
            } catch (err) {
                reject(DatabaseUtil.wrapError(err));
            }
        });
    }

    async _pragmaRaw(pragma, options) {
        options = ObjectUtil.guaranteeObject(options);

        const sql = RegexUtil.templateReplace(SqliteConnection.pragmaSql.run, { pragma }),
            rows = await this._queryRaw("all", sql);

        if (!options.simple) {
            return rows;
        }

        const firstRow = Util.first(rows);

        if (!TypeTester.isObject(firstRow)) {
            return undefined;
        }

        const firstKey = Util.first(Object.keys(firstRow));
        return firstRow[firstKey];
    }

    async _identifierPragmaRaw(template, identifierName, identifierValue, label) {
        const quotedIdentifier = DatabaseUtil.quoteIdentifier(identifierValue, label);

        const pragma = RegexUtil.templateReplace(template, {
            [identifierName]: quotedIdentifier
        });

        const rows = await this._pragmaRaw(pragma);

        return Array.from(rows);
    }

    async _tableSchemaRaw(table) {
        const [base, extended] = await Promise.all([
            this._identifierPragmaRaw(SqliteConnection.pragmaSql.tableInfo, "tableName", table, "Table name"),
            this._identifierPragmaRaw(SqliteConnection.pragmaSql.tableXInfo, "tableName", table, "Table name")
        ]);

        return {
            base: new Set(base.map(row => row.name)),
            extended: new Set(extended.map(row => row.name)),
            baseColumns: new Map(base.map(row => [row.name, row])),
            extendedColumns: new Map(extended.map(row => [row.name, row]))
        };
    }

    _loadExtensionRaw(extensionPath) {
        return new Promise((resolve, reject) => {
            if (this.db === null) {
                reject(new DatabaseError("The database is not open"));
                return;
            }

            extensionPath = path.resolve(extensionPath);

            if (this._loadedExtensions.has(extensionPath)) {
                resolve(this);
                return;
            }

            try {
                this.db.loadExtension(extensionPath, err => {
                    if (err) {
                        reject(DatabaseUtil.wrapError(err));
                        return;
                    }

                    this._loadedExtensions.add(extensionPath);
                    this._extensionPaths.add(extensionPath);

                    resolve(this);
                });
            } catch (err) {
                reject(DatabaseUtil.wrapError(err));
            }
        });
    }

    async _beginTransactionRaw(mode = this.transactionMode) {
        const sql = SqliteConnection.transactionSql[mode] ?? SqliteConnection.transactionSql.immediate;

        await this._execRaw(sql);
        this.inTransaction = true;
    }

    async _commitRaw() {
        try {
            await this._execRaw(SqliteConnection.commitSql);
            this.inTransaction = false;
        } catch (err) {
            this.inTransaction = false;
            await this._execRaw(SqliteConnection.rollbackSql).catch(() => {});

            throw err;
        }
    }

    async _rollbackRaw() {
        try {
            await this._execRaw(SqliteConnection.rollbackSql);
        } finally {
            this.inTransaction = false;
        }
    }

    async _runSavepointRaw(template, name) {
        const savepoint = DatabaseUtil.quoteIdentifier(name, "Savepoint name");

        const sql = RegexUtil.templateReplace(template, {
            name: savepoint
        });

        await this._execRaw(sql);
        return this;
    }

    async _runSavepoint(template, name) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            return await this._runSavepointRaw(template, name);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    _stepBackup(backup, pages) {
        return new Promise((resolve, reject) => {
            backup.step(pages, err => {
                if (this._throwErrorAsync(resolve, reject, err, false)) {
                    return;
                }

                resolve(true);
            });
        });
    }

    _finishBackup(backup) {
        return new Promise((resolve, reject) => {
            backup.finish(err => {
                if (this._throwErrorAsync(resolve, reject, err)) {
                    return;
                }

                resolve({
                    totalPages: backup.pageCount,
                    remainingPages: backup.remaining
                });
            });
        });
    }

    _setConfig(config) {
        this.filename = config.filename ?? this.filename ?? "";
        this.mode = config.mode ?? this.mode;
        this.eventPrefix = config.eventPrefix ?? this.eventPrefix ?? "con";

        this.WALMode = config.enableWALMode ?? this.WALMode ?? false;

        this.busyTimeout = config.busyTimeout ?? this.busyTimeout ?? null;

        this._extensionPaths = new Set(config.loadExtensions ?? this._extensionPaths ?? []);
        this._customFunctions = new Map(config.customFunctions ?? this._customFunctions ?? []);

        this.safeIntegers = config.safeIntegers ?? this.safeIntegers ?? false;
        this.transactionMode = config.transactionMode ?? this.transactionMode ?? "immediate";

        this.throwErrors = config.throwErrors ?? this.throwErrors ?? true;
        this.autoRollback = config.autoRollback ?? this.autoRollback ?? false;
    }

    _setDatabase(db = null) {
        this.db = db;

        if (db === null) {
            return;
        }

        this._released = false;
        this._loadedExtensions.clear();

        DatabaseUtil.registerEvents(db, this, ConnectionEvents);
    }

    async _bootstrap() {
        if (this.busyTimeout !== null) {
            this.db.configure("busyTimeout", this.busyTimeout);
        }

        for (const extensionPath of this._extensionPaths) {
            await this._loadExtensionRaw(extensionPath);
        }

        for (const { name, callback, argc, deterministic } of this._customFunctions.values()) {
            this.db.createFunction(name, callback, argc, deterministic);
            this._registeredFunctions.add(`${name}:${argc}`);
        }

        if (this.safeIntegers) {
            this.db.defaultSafeIntegers(true);
        }

        await this._pragmaRaw(SqliteConnection.pragmaSql.enableForeignKeys);

        if (this.WALMode) {
            await this._pragmaRaw(SqliteConnection.pragmaSql.enableWALMode);
        }

        return this;
    }

    _deleteDatabase() {
        if (this.db === null) {
            return;
        }

        this.db.configure = _ => {};
        DatabaseUtil.removeEvents(this.db, this, ConnectionEvents);

        this._loadedExtensions.clear();
        this._registeredFunctions.clear();
        this.db = null;
        this.inTransaction = false;
    }

    _prepareStatement(sql, defaultParam, template = null) {
        return new Promise((resolve, reject) => {
            if (!this._checkOpenAsync(resolve, reject)) {
                return;
            }

            let rawSt = null;

            try {
                rawSt = this.db.prepare(sql, ...defaultParam, err => {
                    if (this._throwErrorAsync(resolve, reject, err)) {
                        return;
                    }

                    const prepared = new SqliteStatement(this, sql, defaultParam, rawSt, {
                        template
                    });

                    this.statements.add(prepared);
                    resolve(prepared);
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    _executeSql(method, sql, param, callback) {
        return new Promise((resolve, reject) => {
            if (!this._checkOpenAsync(resolve, reject)) {
                return;
            }

            const _this = this;

            try {
                this.db[method](sql, ...param, function (err, ...args) {
                    if (_this._errorRollbackAsync(resolve, reject, err)) {
                        return;
                    }

                    resolve(callback.call(this, err, ...args));
                });
            } catch (err) {
                DatabaseUtil.settleSyncError(this, resolve, reject, err);
            }
        });
    }

    _extractEachArgs(args) {
        const callback = FunctionUtil.requireFunction(args.at(-1), DatabaseError, "Callback argument is required");

        return {
            params: args.slice(0, -1),
            callback
        };
    }

    async _identifierPragma(template, identifierName, identifierValue, label) {
        if (!(await this._checkOpenPromise())) {
            return;
        }

        try {
            return await this._identifierPragmaRaw(template, identifierName, identifierValue, label);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    _checkOpen(expected = true, msg) {
        const open = this.db !== null;

        if (open === expected) {
            return true;
        }

        return new DatabaseError(msg ?? "The database is not open");
    }

    _checkOpenSync(expected, msg) {
        return DatabaseUtil.checkSync(
            this,
            ConnectionEvents.promiseError,
            this.throwErrors,
            this._checkOpen(expected, msg)
        );
    }

    _checkOpenAsync(resolve, reject, expected, msg) {
        return DatabaseUtil.checkAsync(
            this,
            ConnectionEvents.promiseError,
            this.throwErrors,
            resolve,
            reject,
            this._checkOpen(expected, msg)
        );
    }

    async _checkOpenPromise(expected, msg, resolveValue) {
        return await DatabaseUtil.checkPromise(
            this,
            ConnectionEvents.promiseError,
            this.throwErrors,
            this._checkOpen(expected, msg),
            resolveValue
        );
    }

    _throwErrorSync(err) {
        return DatabaseUtil.throwSync(this, ConnectionEvents.promiseError, this.throwErrors, err);
    }

    _throwErrorAsync(resolve, reject, err, resolveValue) {
        return DatabaseUtil.throwAsync(
            this,
            ConnectionEvents.promiseError,
            this.throwErrors,
            resolve,
            reject,
            err,
            resolveValue
        );
    }

    _errorRollbackAsync(resolve, reject, err) {
        if (!err) {
            return false;
        }

        if (this.autoRollback && this.inTransaction) {
            this.rollback()
                .catch(() => {})
                .then(() => {
                    this.emit(ConnectionEvents.autoRollback);
                    this._throwErrorAsync(resolve, reject, err);
                });
        } else {
            this._throwErrorAsync(resolve, reject, err);
        }

        return true;
    }

    async _throwErrorPromise(err, resolveValue) {
        return await DatabaseUtil.throwPromise(
            this,
            ConnectionEvents.promiseError,
            this.throwErrors,
            err,
            resolveValue
        );
    }
}

export default SqliteConnection;
