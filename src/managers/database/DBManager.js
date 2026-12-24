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
        try {
            await fs.mkdir(this._dbDir, { recursive: true });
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

    async unload() {
        return await this._unloadDatabase();
    }

    static _dbOptions = {
        queryExtension: dbFilenames.queryExtension,
        queryEncoding: dbFilenames.queryEncoding
    };

    _resolveScopedPath(base) {
        return FileUtil.resolve(base, this.dbName);
    }

    _setPaths() {
        this._dbDir = getConfig().dbPath;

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

        if (!(await this.checkDatabase())) {
            await this._createDatabase();
        }

        await db.load();
        getLogger().info(`Successfully loaded ${this.dbName} database.`);
    }

    async _unloadDatabase() {
        await this[this.fieldName].close();
        delete this[this.fieldName];

        getLogger().info(`Successfully closed ${this.dbName} database.`);
    }
}

export default DBManager;
