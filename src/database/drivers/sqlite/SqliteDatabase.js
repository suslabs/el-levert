import path from "node:path";
import EventEmitter from "node:events";

import StatementRegistry from "../common/StatementRegistry.js";

import SqlitePool from "./SqlitePool.js";
import SqliteConnection from "./SqliteConnection.js";
import SqliteStatementContainer from "./SqliteStatementContainer.js";

import MigrationLoader from "../../../loaders/migration/MigrationLoader.js";

import { PoolEvents } from "./PoolEvents.js";
import { ConnectionEvents } from "./ConnectionEvents.js";
import { EventPrefixes } from "./EventPrefixes.js";
import { DatabaseEvents } from "./DatabaseEvents.js";
import OpenModes from "./OpenModes.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";
import RegexUtil from "../../../util/misc/RegexUtil.js";

import DatabaseError from "../../../errors/DatabaseError.js";

class SqliteDatabase extends EventEmitter {
    static migrationSql = Object.freeze({
        createTable:
            "CREATE TABLE IF NOT EXISTS {{tableName}} " +
            "(id INTEGER PRIMARY KEY, name TEXT NOT NULL, up TEXT NOT NULL, down TEXT NOT NULL)",
        selectApplied: "SELECT id, name, up, down FROM {{tableName}} ORDER BY id ASC",
        deleteApplied: "DELETE FROM {{tableName}} WHERE id = $id",
        insertApplied: "INSERT INTO {{tableName}} (id, name, up, down) VALUES ($id, $name, $up, $down)"
    });

    static getMigrationSql(table = "migrations") {
        const tableName = DatabaseUtil.quoteIdentifier(table, "Migration table name");

        return Object.freeze(
            Object.fromEntries(
                Object.entries(this.migrationSql).map(([name, sql]) => [
                    name,
                    RegexUtil.templateReplace(sql, { tableName })
                ])
            )
        );
    }

    constructor(filename, mode, config, session) {
        super();

        this.filename = filename;
        this.mode = mode ?? OpenModes.OPEN_RWCREATE;

        config = ObjectUtil.guaranteeObject(config);
        this.config = config;
        this.options = {};

        this._setConfig(config);

        this.pool = null;
        this.inTransaction = false;
        this.statements = new StatementRegistry();

        this._root = null;
        this._conn = null;

        this._released = false;
        this._opening = null;
        this._disposePromise = null;
        this._closeOnEnd = false;
        this._autoRollbackListener = null;
        this._connectionListeners = new WeakMap();

        if (session != null) {
            this._initSession(session.root, session.conn, session.options);
        }
    }

    get db() {
        return this._inSession ? this._conn : this.pool;
    }

    async open() {
        if (this._opening !== null) {
            return await this._opening;
        }

        if (!(await this._checkSessionClosedPromise())) {
            return;
        }

        if (!(await this._checkDatabaseClosedPromise(`Cannot open database. ${SqliteDatabase._dbOpenMsg}`))) {
            return;
        }

        const promise = this._openInternal();
        this._opening = promise;

        try {
            return await promise;
        } finally {
            if (this._opening === promise) {
                this._opening = null;
            }
        }
    }

    async close() {
        if (this._inSession) {
            return await this._dispose();
        }

        if (!(await this._checkDatabaseOpenPromise(`Cannot close database. ${SqliteDatabase._dbNotOpenMsg}`))) {
            return;
        }

        const pool = this.pool;
        this.pool = null;

        try {
            await this.statements.finalizeAll();
        } finally {
            try {
                await pool.empty();
            } finally {
                DatabaseUtil.removePrefixedEvents(pool, this, EventPrefixes.pool, PoolEvents);
            }
        }
    }

    configure(...args) {
        if (!this._checkDatabaseOpenSync()) {
            return;
        }

        if (this._inSession) {
            this._conn.configure(...args);
        } else {
            for (const conn of this.pool.connections) {
                conn.configure(...args);
            }
        }

        if (args[0] === "busyTimeout" && !this._inSession) {
            this._setBusyTimeout(args[1]);
            this._applyConfig({
                busyTimeout: args[1]
            });
        }

        return this;
    }

    run(sql, ...param) {
        return this._callConnection("run", sql, ...param);
    }

    get(sql, ...param) {
        return this._callConnection("get", sql, ...param);
    }

    all(sql, ...param) {
        return this._callConnection("all", sql, ...param);
    }

    each(sql, ...args) {
        return this._callConnection("each", sql, ...args);
    }

    exec(sql) {
        return this._callConnection("exec", sql);
    }

    async use(callback) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        if (this._inSession) {
            return await callback(this);
        }

        return await this._useManagedSession(callback);
    }

    async prepare(sql, ...param) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        if (this._inSession) {
            const st = await this._conn.prepare(sql, ...param);

            if (typeof st !== "undefined") {
                this.statements.add(st);
            }

            return st;
        }

        return await this._prepareStatementContainer(sql, param);
    }

    async bindStatement(st) {
        if (!this._inSession || !(st instanceof SqliteStatementContainer)) {
            return st;
        }

        return await st.bindToConnection(this._conn);
    }

    async beginTransaction(mode = this.transactionMode) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        return await this._beginTransaction(mode);
    }

    async commit() {
        if (this._inSession) {
            try {
                return await this._commitTransaction();
            } finally {
                await this._finalizeTransactionEnd();
            }
        }

        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        return await this._throwErrorPromise(
            new DatabaseError("Cannot commit the pooled root database; commit the session instead"),
            this
        );
    }

    async rollback() {
        if (this._inSession) {
            try {
                return await this._rollbackTransaction();
            } finally {
                await this._finalizeTransactionEnd();
            }
        }

        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        return await this._throwErrorPromise(
            new DatabaseError("Cannot roll back the pooled root database; roll back the session instead"),
            this
        );
    }

    async transaction(callback, mode = this.transactionMode) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        return await this._runTransaction(callback, mode);
    }

    transactionDeferred(callback) {
        return this.transaction(callback, "deferred");
    }

    transactionImmediate(callback) {
        return this.transaction(callback, "immediate");
    }

    transactionExclusive(callback) {
        return this.transaction(callback, "exclusive");
    }

    async loadExtension(extensionPath) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        extensionPath = path.resolve(extensionPath);

        if (this._inSession) {
            try {
                await this._conn._loadExtensionRaw(extensionPath);
                return this;
            } catch (err) {
                return await this._throwErrorPromise(err);
            }
        }

        try {
            const loaded = await this._useConnection(conn => conn._loadExtensionRaw(extensionPath));

            if (loaded === null) {
                return;
            }
        } catch (err) {
            return await this._throwErrorPromise(err);
        }

        this._addExtensionPath(extensionPath);
        this._applyConfig({
            loadExtensions: this._getExtensionPaths()
        });

        return this;
    }

    createFunction(name, callback, argc = -1, deterministic = false) {
        if (!this._checkDatabaseOpenSync()) {
            return;
        }

        if (this._inSession) {
            this._conn.createFunction(name, callback, argc, deterministic);
            return this;
        }

        for (const conn of this.pool.connections) {
            conn.createFunction(name, callback, argc, deterministic);
        }

        const key = `${name}:${argc}`;

        this._customFunctions.set(key, {
            name,
            callback,
            argc,
            deterministic
        });

        this._applyConfig({
            customFunctions: this._customFunctions
        });

        return this;
    }

    defaultSafeIntegers(enabled = true) {
        if (!this._checkDatabaseOpenSync()) {
            return;
        }

        if (this._inSession) {
            this.safeIntegers = enabled;
            this._conn.defaultSafeIntegers(enabled);

            return this;
        }

        this.safeIntegers = enabled;
        this._state.safeIntegers = enabled;

        this._applyConfig({
            safeIntegers: enabled
        });

        for (const conn of this.pool.connections) {
            conn.defaultSafeIntegers(enabled);
        }

        return this;
    }

    pragma(pragma, options) {
        return this._callConnection("pragma", pragma, options);
    }

    tableInfo(table) {
        return this._callConnection("tableInfo", table);
    }

    tableXInfo(table) {
        return this._callConnection("tableXInfo", table);
    }

    foreignKeyList(table) {
        return this._callConnection("foreignKeyList", table);
    }

    indexList(table) {
        return this._callConnection("indexList", table);
    }

    indexInfo(index) {
        return this._callConnection("indexInfo", index);
    }

    tableExists(table) {
        return this._callConnection("tableExists", table);
    }

    tableSchema(table) {
        return this._callConnection("tableSchema", table);
    }

    tableDetails(table) {
        return this._callConnection("tableDetails", table);
    }

    enableWALMode() {
        return this._setWALModeState(true);
    }

    disableWALMode() {
        return this._setWALModeState(false);
    }

    interrupt() {
        if (!this._checkDatabaseOpenSync()) {
            return;
        }

        for (const conn of this._getInterruptConnections()) {
            conn.interrupt();
        }

        return this;
    }

    async vacuum() {
        await this._callConnection("vacuum");
        return this;
    }

    backup(destination, options) {
        return this._callConnection("backup", destination, options);
    }

    async migrate(options) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        options = ObjectUtil.guaranteeObject(options);

        const force = options.force,
            table = options.table ?? "migrations";

        let migrationsPath = options.migrationsPath ?? "./migrations",
            sql;

        try {
            sql = SqliteDatabase.getMigrationSql(table);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }

        migrationsPath = path.resolve(migrationsPath);

        const migrations = await this._getMigrations(migrationsPath);

        const migrated = await this._runMigrationTransaction(async tx => {
            await this._withMigrationStatements(tx, sql, async sts => {
                const appliedRows = await sts.selectApplied.all();
                await this._syncMigrations(tx, sts, migrations, appliedRows, force);
            });

            return true;
        });

        if (migrated !== true) {
            return;
        }

        return this;
    }

    static _dbOpenMsg = "The database is open";
    static _dbNotOpenMsg = "The database is not open";
    static _sessionNotOpenMsg = "The database session is not open";

    get _inSession() {
        return this._root !== null;
    }

    get _open() {
        if (this._inSession) {
            return this._conn !== null && !this._released && this._conn.db !== null;
        }

        return this.pool !== null;
    }

    get _state() {
        return this._root ?? this;
    }

    async _setWALModeState(enabled) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        const pragma = enabled ? SqliteConnection.pragmaSql.enableWALMode : SqliteConnection.pragmaSql.disableWALMode;

        try {
            const applied = await this._useConnection(async conn => {
                await conn._pragmaRaw(pragma);
                conn.WALMode = enabled;

                return true;
            });

            if (applied === null) {
                return;
            }
        } catch (err) {
            return await this._throwErrorPromise(err);
        }

        if (!this._inSession) {
            this._setWALMode(enabled);
            this._applyConfig({
                enableWALMode: enabled
            });
        }

        return this;
    }

    _setConfig(config) {
        this.WALMode = config.enableWALMode ?? false;

        this.min = config.min ?? 1;
        this.max = config.max ?? 4;

        this.acquireTimeout = config.acquireTimeout ?? 5 * Util.durationMillis.second;
        this.busyTimeout = config.busyTimeout;
        this.delayRelease = config.delayRelease ?? false;

        this._extensionPaths = new Set(Array.from(config.loadExtensions ?? [], item => path.resolve(item)));
        this._customFunctions = new Map(config.customFunctions ?? []);

        this.safeIntegers = config.safeIntegers ?? false;
        this.transactionMode = config.transactionMode ?? "immediate";

        this.throwErrors = config.throwErrors ?? true;
        this.autoRollback = config.autoRollback ?? false;
    }

    _setRoot(root) {
        this.pool = root.pool;
        this._root = root;
    }

    _syncRootState(root) {
        this.throwErrors = root.throwErrors;
        this.autoRollback = root.autoRollback;

        this.WALMode = root.WALMode;
        this.busyTimeout = root.busyTimeout;
        this.delayRelease = root.delayRelease;
        this._customFunctions = root._customFunctions;
        this.safeIntegers = root.safeIntegers;
        this.transactionMode = root.transactionMode;
    }

    _setOptions(options) {
        this._closeOnEnd = options.closeOnEnd ?? false;
    }

    _registerConnection(conn, target) {
        let listeners = this._connectionListeners.get(conn);

        if (typeof listeners === "undefined") {
            listeners = new Map();
            this._connectionListeners.set(conn, listeners);
        }

        const prefixedListeners = new Map();

        for (const event of DatabaseUtil.getEventValues(ConnectionEvents)) {
            const listener = (...args) => target.emit(`${conn.eventName}_${event}`, ...args);
            conn.on(event, listener);
            prefixedListeners.set(event, listener);
        }

        const promiseErrorListener = err => target.emit(DatabaseEvents.promiseError, err);
        conn.on(ConnectionEvents.promiseError, promiseErrorListener);

        listeners.set(target, {
            prefixedListeners,
            promiseErrorListener
        });
    }

    _setConnection(conn) {
        this._conn = conn;
        this.inTransaction = conn.inTransaction;

        this._root._registerConnection(conn, this);
    }

    async _releaseConnection(conn, target = this) {
        if (this.delayRelease) {
            await new Promise(resolve => setImmediate(resolve));
        }

        const listeners = this._connectionListeners.get(conn),
            targetListeners = listeners?.get(target);

        if (typeof targetListeners !== "undefined") {
            for (const [event, listener] of targetListeners.prefixedListeners) {
                conn.removeListener(event, listener);
            }

            conn.removeListener(ConnectionEvents.promiseError, targetListeners.promiseErrorListener);
            listeners.delete(target);
        }

        if (typeof listeners !== "undefined" && Util.empty(listeners)) {
            this._connectionListeners.delete(conn);
        }

        conn.release();
    }

    _dispose() {
        if (!this._inSession) {
            return Promise.resolve();
        }

        if (this._disposePromise !== null) {
            return this._disposePromise;
        }

        this._released = true;
        this._disposePromise = this._disposeInternal();

        return this._disposePromise;
    }

    async _disposeInternal() {
        await this.statements.finalizeAll().catch(() => {});

        if (this._conn.inTransaction) {
            await this._conn.rollback().catch(() => {});
        }

        this._conn.removeListener(ConnectionEvents.autoRollback, this._autoRollbackListener);
        this._autoRollbackListener = null;

        this._conn.throwErrors = this._prevConnThrowErrors;

        try {
            await this._root._releaseConnection(this._conn, this);
        } finally {
            this._conn = null;
            this.inTransaction = false;
        }
    }

    _setAutoRollbackHandler() {
        this._autoRollbackListener = () => {
            this.inTransaction = false;

            if (this._closeOnEnd) {
                this._dispose().catch(_ => {});
            }
        };

        this._conn.on(ConnectionEvents.autoRollback, this._autoRollbackListener);
    }

    _initSession(root, conn, options) {
        this.options = ObjectUtil.guaranteeObject(options);

        this._setRoot(root);
        this._syncRootState(root);

        this._setOptions(this.options);
        this._setConnection(conn);

        this._prevConnThrowErrors = conn.throwErrors;

        if (typeof this.options.throwErrors === "boolean") {
            this.throwErrors = this.options.throwErrors;
            conn.throwErrors = this.options.throwErrors;
        }

        this._setAutoRollbackHandler();
    }

    _getPoolConfig() {
        return {
            ...this.config,

            enableWALMode: this.WALMode,

            min: this.min,
            max: this.max,

            acquireTimeout: this.acquireTimeout,

            busyTimeout: this.busyTimeout,
            delayRelease: this.delayRelease,

            loadExtensions: this._extensionPaths,
            customFunctions: this._customFunctions,
            safeIntegers: this.safeIntegers,
            transactionMode: this.transactionMode,

            throwErrors: this.throwErrors,
            autoRollback: this.autoRollback,

            filename: this.filename,
            mode: this.mode,
            eventPrefix: EventPrefixes.connection
        };
    }

    _applyConfig(config) {
        this._state.pool.applyConfig(config);
    }

    _addExtensionPath(resolved) {
        this._state._extensionPaths.add(resolved);
    }

    _getExtensionPaths() {
        return this._state._extensionPaths;
    }

    _setWALMode(enabled) {
        this.WALMode = enabled;
        this._state.WALMode = enabled;
    }

    _setBusyTimeout(value) {
        this.busyTimeout = value;
        this._state.busyTimeout = value;
    }

    _getInterruptConnections() {
        return this._inSession ? [this._conn] : this.pool.connections;
    }

    async _prepareStatementContainer(sql, param) {
        const st = new SqliteStatementContainer(this, sql, param);
        this.statements.add(st);

        for (const conn of this.pool.connections) {
            await st.bindToConnection(conn);
        }

        return st;
    }

    _syncConnectionFunctions(conn) {
        for (const entry of this._state._customFunctions.values()) {
            const key = `${entry.name}:${entry.argc}`;

            if (conn._registeredFunctions.has(key)) {
                continue;
            }

            conn.createFunction(entry.name, entry.callback, entry.argc, entry.deterministic);
        }
    }

    async _syncConnectionStatements(conn) {
        for (const st of this._state.statements) {
            if (st.finalized || !(st instanceof SqliteStatementContainer)) {
                continue;
            }

            await st.bindToConnection(conn);
        }
    }

    async _syncConnectionExtensions(conn) {
        for (const extensionPath of this._state._extensionPaths) {
            if (conn._loadedExtensions.has(extensionPath)) {
                continue;
            }

            await conn._loadExtensionRaw(extensionPath);
        }
    }

    async _syncConnectionState(conn) {
        await this._syncConnectionExtensions(conn);
        this._syncConnectionFunctions(conn);
        await this._syncConnectionStatements(conn);
    }

    async _acquireConnection() {
        const conn = await this.pool.acquire();

        if (typeof conn === "undefined") {
            return null;
        }

        try {
            this._registerConnection(conn, this);
            await this._syncConnectionState(conn);
        } catch (err) {
            await this._releaseConnection(conn).catch(() => {});
            throw err;
        }

        return conn;
    }

    async _createSession(options = {}) {
        const conn = await this.pool.acquire();

        if (typeof conn === "undefined") {
            return null;
        }

        let session;

        try {
            session = new SqliteDatabase(this.filename, this.mode, this.config, {
                root: this,
                conn,
                options
            });

            await this._syncConnectionState(conn);
        } catch (err) {
            if (typeof session !== "undefined") {
                await session.close().catch(() => {});
            } else {
                conn.release();
            }

            throw err;
        }

        return session;
    }

    async _useManagedSession(callback, options = {}) {
        const session = await this._createSession(options);

        if (session === null) {
            return null;
        }

        try {
            return await callback(session);
        } finally {
            await session.close().catch(() => {});
        }
    }

    async _beginTransaction(mode) {
        if (!this._inSession) {
            const session = await this._createSession({
                closeOnEnd: true
            });

            if (session === null) {
                return null;
            }

            try {
                await session._conn._beginTransactionRaw(mode);
                session.inTransaction = true;

                return session;
            } catch (err) {
                await session.close().catch(() => {});
                return await this._throwErrorPromise(err);
            }
        }

        if (this.inTransaction) {
            return this;
        }

        try {
            await this._conn._beginTransactionRaw(mode);
            this.inTransaction = true;

            return this;
        } catch (err) {
            return await this._throwErrorPromise(err);
        }
    }

    async _commitTransaction() {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        if (!this.inTransaction) {
            return this;
        }

        try {
            await this._conn.commit();
        } finally {
            this.inTransaction = false;
        }

        return this;
    }

    async _rollbackTransaction() {
        if (!(await this._checkDatabaseOpenPromise())) {
            return;
        }

        if (!this.inTransaction) {
            return this;
        }

        try {
            await this._conn.rollback();
        } finally {
            this.inTransaction = false;
        }

        return this;
    }

    async _finalizeTransactionEnd() {
        if (!this._closeOnEnd) {
            return this;
        }

        await this._dispose();
        return this;
    }

    async _useConnection(callback) {
        if (!(await this._checkDatabaseOpenPromise())) {
            return null;
        }

        const conn = this._inSession ? this._conn : await this._acquireConnection();

        if (conn === null) {
            return null;
        }

        try {
            return await callback(conn);
        } finally {
            if (!this._inSession) {
                await this._releaseConnection(conn);
            }
        }
    }

    _callConnection(method, ...args) {
        return this._useConnection(conn => conn[method](...args));
    }

    async _useStatementContainer(container, callback) {
        return await this._useConnection(async conn => {
            const st = await container.bindToConnection(conn);

            if (typeof st === "undefined") {
                return;
            }

            return await callback(st);
        });
    }

    async _runSessionTransaction(callback, mode) {
        try {
            await this._conn._beginTransactionRaw(mode);
            this.inTransaction = true;
        } catch (err) {
            return await this._throwErrorPromise(err);
        }

        let result;

        try {
            result = await callback(this);
        } catch (err) {
            await this._conn._rollbackRaw().catch(() => {});
            this.inTransaction = false;

            throw err;
        }

        if (!this.inTransaction) {
            return result;
        }

        try {
            await this._conn._commitRaw();
            this.inTransaction = false;

            return result;
        } catch (err) {
            this.inTransaction = false;
            return await this._throwErrorPromise(err);
        }
    }

    async _runNestedTransaction(callback) {
        const savepoint = this._conn.nextSavepointName();

        try {
            await this._conn._runSavepointRaw(SqliteConnection.transactionSql.createSavepoint, savepoint);
        } catch (err) {
            return await this._throwErrorPromise(err);
        }

        let result;

        try {
            result = await callback(this);
        } catch (err) {
            await this._conn
                ._runSavepointRaw(SqliteConnection.transactionSql.rollbackToSavepoint, savepoint)
                .catch(() => {});
            await this._conn
                ._runSavepointRaw(SqliteConnection.transactionSql.releaseSavepoint, savepoint)
                .catch(() => {});

            throw err;
        }

        if (!this.inTransaction) {
            return result;
        }

        try {
            await this._conn._runSavepointRaw(SqliteConnection.transactionSql.releaseSavepoint, savepoint);
            return result;
        } catch (err) {
            await this._conn
                ._runSavepointRaw(SqliteConnection.transactionSql.rollbackToSavepoint, savepoint)
                .catch(() => {});
            await this._conn
                ._runSavepointRaw(SqliteConnection.transactionSql.releaseSavepoint, savepoint)
                .catch(() => {});

            return await this._throwErrorPromise(err);
        }
    }

    async _runTransaction(callback, mode) {
        if (!this._inSession) {
            return await this._useManagedSession(session => session.transaction(callback, mode));
        }

        if (!this.inTransaction) {
            return await this._runSessionTransaction(callback, mode);
        }

        return await this._runNestedTransaction(callback);
    }

    async _runMigrationTransaction(callback) {
        if (!this._inSession) {
            try {
                return await this._useManagedSession(session => session.transactionImmediate(callback), {
                    throwErrors: true
                });
            } catch (err) {
                return await this._throwErrorPromise(err);
            }
        }

        const prevThrowErrors = this.throwErrors,
            prevConnThrowErrors = this._conn.throwErrors;

        this.throwErrors = true;
        this._conn.throwErrors = true;

        let migrationErr = null;

        try {
            return await this.transactionImmediate(callback);
        } catch (err) {
            migrationErr = err;
        } finally {
            this.throwErrors = prevThrowErrors;

            if (this._conn !== null) {
                this._conn.throwErrors = prevConnThrowErrors;
            }
        }

        if (migrationErr !== null) {
            return await this._throwErrorPromise(migrationErr);
        }
    }

    async _getMigrations(location) {
        const migrationLoader = new MigrationLoader(location, null),
            [migrations] = await migrationLoader.load();

        return migrations;
    }

    async _finalizeMigrationStatements(sts) {
        await Promise.all(
            Object.values(sts)
                .filter(Boolean)
                .map(st => st.finalize().catch(_ => {}))
        );
    }

    async _withMigrationStatements(tx, sql, callback) {
        const sts = {};

        try {
            sts.createTable = await tx.prepare(sql.createTable);
            await sts.createTable.run();

            sts.selectApplied = await tx.prepare(sql.selectApplied);
            sts.deleteApplied = await tx.prepare(sql.deleteApplied);
            sts.insertApplied = await tx.prepare(sql.insertApplied);

            return await callback(sts);
        } finally {
            await this._finalizeMigrationStatements(sts);
        }
    }

    async _rollbackMigration(tx, sts, migration) {
        return await tx.transactionImmediate(async nested => {
            if (migration.down) {
                await nested.exec(migration.down);
            }

            await sts.deleteApplied.run({
                $id: migration.id
            });
        });
    }

    async _rollbackMigrations(tx, sts, migrations, applied, force) {
        const lastMigration = migrations.at(-1),
            previous = Array.from(applied).sort((a, b) => b.id - a.id);

        for (const migration of previous) {
            const missingFromFiles = !migrations.some(candidate => candidate.id === migration.id),
                rollbackPastForce = Number.isInteger(force) && migration.id > force,
                rerunLast = force === "last" && migration.id === lastMigration?.id;

            if (!missingFromFiles && !rollbackPastForce && !rerunLast) {
                break;
            }

            await this._rollbackMigration(tx, sts, migration);
            applied = applied.filter(item => item.id !== migration.id);
        }

        return applied;
    }

    async _applyMigration(tx, sts, migration) {
        return await tx.transactionImmediate(async nested => {
            if (migration.up) {
                await nested.exec(migration.up);
            }

            await sts.insertApplied.run({
                $id: migration.id,
                $name: migration.name,
                $up: migration.up,
                $down: migration.down
            });
        });
    }

    async _applyMigrations(tx, sts, migrations, applied, force, lastMigration) {
        if (Util.empty(migrations)) {
            return;
        }

        const lastAppliedId = Util.empty(applied) ? 0 : applied.at(-1).id,
            maxMigrationId = Number.isInteger(force) ? force : lastMigration.id;

        for (const migration of migrations) {
            if (migration.id <= lastAppliedId || migration.id > maxMigrationId) {
                continue;
            }

            await this._applyMigration(tx, sts, migration);
        }
    }

    async _syncMigrations(tx, sts, migrations, appliedRows, force) {
        const lastMigration = migrations.at(-1),
            applied = await this._rollbackMigrations(tx, sts, migrations, appliedRows, force);

        await this._applyMigrations(tx, sts, migrations, applied, force, lastMigration);
    }

    async _openInternal() {
        const pool = new SqlitePool(this._getPoolConfig());
        DatabaseUtil.registerPrefixedEvents(pool, this, EventPrefixes.pool, PoolEvents);

        try {
            await pool.open();
            this.pool = pool;

            return this;
        } catch (err) {
            try {
                await pool.empty();
            } finally {
                DatabaseUtil.removePrefixedEvents(pool, this, EventPrefixes.pool, PoolEvents);
            }

            return await this._throwErrorPromise(err);
        }
    }

    _checkDatabaseClosed(msg) {
        if (!this._open) {
            return true;
        }

        return new DatabaseError(msg ?? SqliteDatabase._dbOpenMsg);
    }

    async _checkDatabaseClosedPromise(msg, resolveValue) {
        return await DatabaseUtil.checkPromise(
            this,
            DatabaseEvents.promiseError,
            this.throwErrors,
            this._checkDatabaseClosed(msg),
            resolveValue
        );
    }

    _checkSessionClosed() {
        if (!this._inSession) {
            return true;
        }

        return new DatabaseError("Cannot open a transaction session");
    }

    async _checkSessionClosedPromise(resolveValue) {
        return await DatabaseUtil.checkPromise(
            this,
            DatabaseEvents.promiseError,
            this.throwErrors,
            this._checkSessionClosed(),
            resolveValue
        );
    }

    _checkDatabaseOpen(msg) {
        if (this._open) {
            return true;
        }

        const defaultMsg = this._inSession ? SqliteDatabase._sessionNotOpenMsg : SqliteDatabase._dbNotOpenMsg;
        return new DatabaseError(msg ?? defaultMsg);
    }

    _checkDatabaseOpenSync(msg) {
        return DatabaseUtil.checkSync(
            this,
            DatabaseEvents.promiseError,
            this.throwErrors,
            this._checkDatabaseOpen(msg)
        );
    }

    async _checkDatabaseOpenPromise(msg, resolveValue) {
        return await DatabaseUtil.checkPromise(
            this,
            DatabaseEvents.promiseError,
            this.throwErrors,
            this._checkDatabaseOpen(msg),
            resolveValue
        );
    }

    _throwErrorSync(err) {
        return DatabaseUtil.throwSync(this, DatabaseEvents.promiseError, this.throwErrors, err);
    }

    async _throwErrorPromise(err, resolveValue) {
        return await DatabaseUtil.throwPromise(this, DatabaseEvents.promiseError, this.throwErrors, err, resolveValue);
    }
}

export default SqliteDatabase;
