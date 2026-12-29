import DirectoryLoader from "../DirectoryLoader.js";
import MigrationFileLoader from "./MigrationFileLoader.js";

import { LoadStatus } from "../LoadStatus.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import DatabaseError from "../../errors/DatabaseError.js";

class MigrationLoader extends DirectoryLoader {
    constructor(dirPath, logger, options) {
        options = ObjectUtil.guaranteeObject(options);

        super("migration", dirPath, logger, {
            throwOnFailure: true,
            ...options,
            dataField: "migrations",
            pluralName: "migrations",
            fileExtension: ".sql",
            fileLoaderClass: MigrationFileLoader
        });
    }

    async load() {
        const status = await super.load();

        if (status === LoadStatus.failed) {
            return status;
        }

        delete this.migrations;
        this._getMigrations();

        return LoadStatus.successful;
    }

    _getMigrations() {
        if (Array.isArray(this.migrations)) {
            return this.migrations;
        }

        if (!(this.data instanceof Map)) {
            this.migrations = [];
            return this.migrations;
        }

        const migrations = Array.from(this.data.values()).sort((a, b) => a.id - b.id),
            seenIds = new Set();

        for (const migration of migrations) {
            if (seenIds.has(migration.id)) {
                throw new DatabaseError(`Duplicate migration ID: ${migration.id}`);
            }

            seenIds.add(migration.id);
        }

        this.migrations = migrations;
        return migrations;
    }
}

export default MigrationLoader;
