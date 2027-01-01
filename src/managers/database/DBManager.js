import fs from "node:fs/promises";

import Manager from "../Manager.js";

import { getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import FileUtil from "../../util/misc/FileUtil.js";

import dbFilenames from "../../database/config/dbFilenames.json" assert { type: "json" };

class DBManager extends Manager {
    constructor(enabled, dbName, fieldName, classType) {
        super(enabled);

        this.dbName = dbName;
        this.fieldName = fieldName;

        this._classType = classType;

        this._setPaths();
    }

    async checkDatabase() {
        await fs.mkdir(this._dbDir, { recursive: true });

        try {
            await fs.access(this._dbPath);
            return true;
        } catch (err) {
            return err.code === "ENOENT"
                ? false
                : (() => {
                      throw err;
                  })();
        }
    }

    async load() {
        return await this._loadDatabase();
    }

    async unload(drain) {
        return await this._unloadDatabase(drain);
    }

    static _dbOptions = {
        queryExtension: dbFilenames.queryExtension,
        queryEncoding: dbFilenames.queryEncoding
    };

    _resolveScopedPath(base) {
        return FileUtil.resolve(base, this.dbName);
    }

    _setPaths() {
        this._dbDir = getConfig().paths.db;

        const dbFilename = dbFilenames[this.dbName];
        this._dbPath = FileUtil.resolve(this._dbDir, dbFilename);

        this._queryDir = this._resolveScopedPath(dbFilenames.queryPath);
        this._migrationsDir = this._resolveScopedPath(dbFilenames.migrationsPath);
    }

    async _createDatabase() {
        const name = Util.capitalize(this.dbName);
        getLogger().info(`${name} database not found. Creating at path: ${this._dbPath}`);

        await this[this.fieldName].create();
    }

    async _loadDatabase() {
        const db = new this._classType(this._dbPath, this._queryDir, {
            ...DBManager._dbOptions,
            migrationsPath: this._migrationsDir,
            logger: getLogger()
        });

        this[this.fieldName] = db;

        try {
            if (!(await this.checkDatabase())) {
                await this._createDatabase();
            }

            await db.load();
            getLogger().info(`Successfully loaded ${this.dbName} database.`);
        } catch (err) {
            await this._unloadDatabase().catch(closeErr => {
                getLogger().error(`Failed to close ${this.dbName} database:`, closeErr);
            });

            throw err;
        }
    }

    async _unloadDatabase(drain) {
        const db = this[this.fieldName];

        if (typeof db === "undefined") {
            return;
        }

        let drainError = null;

        if (typeof drain === "function") {
            try {
                await drain();
            } catch (err) {
                drainError = err;
                getLogger().error(`Failed to drain ${this.dbName} database before closing:`, err);
            }
        }

        delete this[this.fieldName];

        try {
            await db.close();
            getLogger().info(`Successfully closed ${this.dbName} database.`);
        } catch (err) {
            if (drainError === null) {
                throw err;
            }

            getLogger().error(`Failed to close ${this.dbName} database:`, err);
        }

        if (drainError !== null) {
            throw drainError;
        }
    }
}

export default DBManager;
