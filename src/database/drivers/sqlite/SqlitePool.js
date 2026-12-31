import EventEmitter from "node:events";

import SqlitePoolConnection from "./SqlitePoolConnection.js";
import ResourcePool from "../../../structures/pool/ResourcePool.js";

import { PoolEvents } from "./PoolEvents.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";

class SqlitePool extends EventEmitter {
    constructor(config) {
        super();

        config = ObjectUtil.guaranteeObject(config);
        this.config = config;

        this._setConfig(config);

        this.connections = new Set();
        this._createPool();
    }

    async open() {
        const readyPromise = this.pool.ready();
        this.pool.start();

        await readyPromise;
    }

    applyConfig(config) {
        config = ObjectUtil.guaranteeObject(config);

        this._setConfig(config);
        Object.assign(this.config, config);

        const connConfig = this._getConnectionConfig();

        for (const conn of this.connections) {
            conn._setConfig(connConfig);
        }
    }

    async acquire() {
        try {
            const conn = await this.pool.acquire();
            conn._released = false;

            this.emit(PoolEvents.acquire, conn);
            return conn;
        } catch (err) {
            return await DatabaseUtil.throwPromise(this, PoolEvents.promiseError, this.throwErrors, err);
        }
    }

    releaseConnection(connection) {
        this.emit(PoolEvents.release, connection);

        if (connection.db === null || connection.inTransaction) {
            return this.pool.destroy(connection);
        }

        return this.pool.release(connection);
    }

    async empty() {
        await this.pool.drain();
        this.emit(PoolEvents.drain);

        await this.pool.clear();
        this.emit(PoolEvents.clear);
    }

    _setConfig(config) {
        this.filename = config.filename ?? this.filename ?? "";
        this.mode = config.mode ?? this.mode;
        this.eventPrefix = config.eventPrefix ?? this.eventPrefix;

        this.enableWALMode = config.enableWALMode ?? this.enableWALMode ?? false;

        this.min = config.min ?? this.min ?? 1;
        this.max = config.max ?? this.max ?? 4;

        this.acquireTimeout = config.acquireTimeout ?? this.acquireTimeout ?? 5 * Util.durationMillis.second;
        this.busyTimeout = config.busyTimeout ?? this.busyTimeout ?? null;
        this.delayRelease = config.delayRelease ?? this.delayRelease ?? false;

        this.loadExtensions = new Set(config.loadExtensions ?? this.loadExtensions ?? []);
        this.customFunctions = new Map(config.customFunctions ?? this.customFunctions ?? []);

        this.safeIntegers = config.safeIntegers ?? this.safeIntegers ?? false;
        this.transactionMode = config.transactionMode ?? this.transactionMode ?? "immediate";

        this.throwErrors = config.throwErrors ?? this.throwErrors ?? true;
        this.autoRollback = config.autoRollback ?? this.autoRollback ?? false;
    }

    _setOptions() {
        const isEphemeral = this.filename === ":memory:" || Util.empty(this.filename);

        const min = isEphemeral ? 1 : Math.max(1, this.min),
            max = isEphemeral ? 1 : Math.max(min, this.max);

        this.options = {
            min,
            max,
            acquireTimeoutMillis: this.acquireTimeout,
            testOnBorrow: true,
            autostart: false
        };
    }

    _getConnectionConfig() {
        return {
            ...this.config,

            enableWALMode: this.enableWALMode,

            min: this.min,
            max: this.max,

            acquireTimeout: this.acquireTimeout,
            busyTimeout: this.busyTimeout,
            delayRelease: this.delayRelease,

            loadExtensions: this.loadExtensions,
            customFunctions: this.customFunctions,
            safeIntegers: this.safeIntegers,
            transactionMode: this.transactionMode,

            throwErrors: this.throwErrors,
            autoRollback: this.autoRollback,

            filename: this.filename,
            mode: this.mode,
            eventPrefix: this.eventPrefix
        };
    }

    _createPoolFactory() {
        return {
            create: async () => {
                const conn = new SqlitePoolConnection(this);
                await conn._openRaw();

                this.connections.add(conn);
                return conn;
            },

            destroy: async conn => {
                this.connections.delete(conn);

                if (conn.db !== null) {
                    await conn.close();
                }
            },

            validate: conn => {
                return conn.db !== null && !conn.inTransaction;
            }
        };
    }

    _createPool() {
        this._setOptions();
        this.pool = new ResourcePool(this._createPoolFactory(), this.options);

        this.pool.on(PoolEvents.factoryCreateError, err => this.emit(PoolEvents.factoryCreateError, err));
        this.pool.on(PoolEvents.factoryDestroyError, err => this.emit(PoolEvents.factoryDestroyError, err));
    }
}

export default SqlitePool;
