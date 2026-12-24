import fs from "node:fs/promises";
import path from "node:path";

import sqlite from "sqlite3";

import JsonLoader from "../../src/loaders/JsonLoader.js";

import TagManager from "../../src/managers/database/TagManager.js";

import Tag from "./mock/FakeTag.js";
import { TagTypes } from "../../src/structures/tag/TagTypes.js";

import DBUpdateModes from "./DBUpdateModes.js";
import TagDifferenceType from "./TagDifferenceType.js";

import Util from "../../src/util/Util.js";
import TypeTester from "../../src/util/TypeTester.js";
import ArrayUtil from "../../src/util/ArrayUtil.js";
import ObjectUtil from "../../src/util/ObjectUtil.js";

import ProgressTracker from "../../src/util/misc/ProgressTracker.js";

import TagCommand from "../../src/commands/tag/tag.js";

import ImporterError from "../../src/errors/ImporterError.js";

class DBImporter {
    static maintenanceSql = Object.freeze({
        deleteQuotas: "DELETE FROM Quotas WHERE user NOT IN (SELECT DISTINCT owner FROM Tags);",
        insertQuota: "INSERT OR REPLACE INTO Quotas (user, quota, count) VALUES ($user, $quota, $count);",
        pruneUsage: "DELETE FROM Usage WHERE count <= 0;"
    });

    static actor = "importer";

    static getDifference(currentTags, importTags, diffTypes = TagDifferenceType.all) {
        if (diffTypes === TagDifferenceType.all) {
            diffTypes = Object.values(TagDifferenceType);
            diffTypes.pop();
        } else {
            diffTypes = ArrayUtil.guaranteeArray(diffTypes);

            if (!diffTypes.every(type => Object.values(TagDifferenceType).includes(type))) {
                throw new ImporterError("Invalid diff types", diffTypes);
            }
        }

        const hasExisting = diffTypes.includes(TagDifferenceType.existing),
            hasNew = diffTypes.includes(TagDifferenceType.new),
            hasDeleted = diffTypes.includes(TagDifferenceType.deleted);

        const diff = {};

        const importNames = importTags.map(tag => tag.name);

        let oldTags, oldNames;

        if (hasExisting || hasDeleted) {
            oldTags = currentTags.filter(tag => tag.isOld);
            oldNames = oldTags.map(tag => tag.name);

            diff.oldTags = oldTags;
        }

        let importVsOld;

        if (hasExisting || hasDeleted) {
            importVsOld = ArrayUtil.diff(oldNames, importNames);
        }

        if (hasExisting) {
            diff.existingTags = importVsOld.shared;
        }

        if (hasNew) {
            const currentNames = currentTags.map(tag => tag.name),
                importVsCurrent = ArrayUtil.diff(currentNames, importNames);

            diff.newTags = importVsCurrent.added;
        }

        if (hasDeleted) {
            diff.deletedTags = importVsOld.removed;
        }

        return diff;
    }

    constructor(tagManager, logger, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.logger = logger;
        this.tagManager = tagManager;
        this.options = options;

        const progress = options.progress ?? true,
            tracker = options.tracker ?? null;

        if (tracker !== null) {
            this.tracker = tracker;
        } else if (progress) {
            this.tracker = new ProgressTracker({
                stream: process.stdout
            });
        } else {
            this.tracker = null;
        }
    }

    async updateDatabase(path, mode = DBUpdateModes.overwrite, options) {
        options = ObjectUtil.guaranteeObject(options);

        path = String(path ?? "").trim();

        if (Util.empty(path)) {
            throw new ImporterError("No import path provided");
        } else if (!Util.nonemptyString(mode)) {
            throw new ImporterError("No update mode provided");
        } else if (!Object.values(DBUpdateModes).includes(mode)) {
            throw new ImporterError("Invalid update mode: " + mode, mode);
        }

        try {
            const stat = await fs.stat(path);

            if (!stat.isFile()) {
                throw new ImporterError(`Path is not a file: ${path}`);
            }
        } catch (err) {
            if (err.code === "ENOENT") {
                throw new ImporterError(`Import file not found: ${path}`);
            }

            throw err;
        }

        const owners = options.owners ?? this.options.owners ?? null;

        let importTags = await this._loadTags(path, { owners }),
            currentTags = await ArrayUtil.fromAsync(this.tagManager.fullDump());

        let diffTypes = [];
        let existingTags, newTags, deletedTags;

        switch (mode) {
            case DBUpdateModes.overwrite:
                diffTypes = TagDifferenceType.all;
                this.logger.warn("Overwriting existing tags...");

                break;
            case DBUpdateModes.amend:
                diffTypes = [TagDifferenceType.existing, TagDifferenceType.new];
                this.logger.warn("Amending existing tags...");

                break;
        }

        ({
            existingTags,
            newTags,
            deletedTags,
            oldTags: currentTags
        } = DBImporter.getDifference(currentTags, importTags, diffTypes));

        importTags = TagManager.getNameMap(importTags);
        currentTags = TagManager.getNameMap(currentTags);

        Tag._fetchFinished = true;

        const deleteCount = mode === DBUpdateModes.overwrite ? deletedTags.length : 0,
            totalWork = deleteCount + existingTags.length + newTags.length;

        this.tracker?.start(totalWork, "Importing tags...");

        let count = 0;

        switch (mode) {
            case DBUpdateModes.overwrite:
                count += await this._deleteTags(deletedTags, currentTags);
            // eslint-disable-next-line no-fallthrough
            case DBUpdateModes.amend:
                count += await this._updateTags(existingTags, importTags, currentTags);
                count += await this._addTags(newTags, importTags, currentTags);

                break;
        }

        this.tracker?.finish();
        this.logger.info(count > 0 ? `Updated ${count} tag(s).` : "No tags were updated successfully.");
    }

    async fix() {
        await this._fixQuotas();
        await this._fixUsage();
        await this.tagManager.tag_db.vacuum();
    }

    async purgeOld() {
        const oldTags = [];

        for await (const tag of this.tagManager.fullDump()) {
            if (tag.isOld) {
                oldTags.push(tag);
            }
        }

        if (Util.empty(oldTags)) {
            this.logger.info("No old tags to purge.");
            return false;
        }

        let count = 0;
        this.tracker?.start(oldTags.length, "Purging old tags...");

        for (const tag of oldTags) {
            this.tracker?.setLabel(`Purging "${tag.name}"`);

            await this.tagManager
                .delete(tag, false, { actor: this.constructor.actor })
                .then(() => count++)
                .catch(err => {
                    this.tracker?.clear();
                    this.logger.error(`Error occured while deleting "${tag.name}":`, err);
                });

            this.tracker?.tick();
        }

        this.tracker?.finish();
        this.logger.info(`Finished purging ${count} old tags.`);

        return true;
    }

    static _requiredTagProps = {
        name: "string",
        body: "string"
    };

    static _parseTag(data) {
        return new Tag({
            ...data,
            ...Tag.parseTagBody(data.body)
        });
    }

    _loadSqliteTags(dbPath) {
        return new Promise((resolve, reject) => {
            const db = new sqlite.Database(dbPath, sqlite.OPEN_READONLY, err => {
                if (err) {
                    reject(err);
                    return;
                }

                db.all("SELECT * FROM Tags;", (queryErr, rows) => {
                    db.close(closeErr => {
                        if (queryErr || closeErr) {
                            reject(queryErr ?? closeErr);
                            return;
                        }

                        const tags = rows.map(row => {
                            const isAlias = Boolean(row.alias || row.aliasName),
                                fallbackAlias = isAlias ? (row.body ?? "") : "";

                            return {
                                ...row,
                                owner: String(row.owner ?? ""),
                                name: String(row.name ?? ""),
                                body: isAlias && !row.aliasName ? "" : String(row.body ?? ""),
                                aliasName: String(row.aliasName ?? fallbackAlias)
                            };
                        });

                        resolve(tags);
                    });
                });
            });
        });
    }

    _validTag(data) {
        if (!TypeTester.validateProps(data, DBImporter._requiredTagProps)) {
            return false;
        }

        if (typeof data.aliasName !== "string" && !Array.isArray(data.hops)) {
            return false;
        }

        const aliasName = data.aliasName || data.hops?.[1] || "",
            alias = Util.nonemptyString(aliasName);

        if (!alias && Util.empty(data.body)) {
            return false;
        }

        let name = data.hops?.[0] ?? data.name,
            err;
        [name, err] = this.tagManager.checkName(name, false);

        const subcommands = TagCommand.info?.subcommands ?? [];

        if (err !== null || subcommands.includes(name)) {
            return false;
        }

        data.name = name;
        data.aliasName = aliasName;
        return true;
    }

    async _loadTags(filePath, options) {
        options = ObjectUtil.guaranteeObject(options);

        const ext = path.extname(filePath).toLowerCase(),
            isDb = ext === ".db" || ext === ".sqlite";

        let data;

        if (isDb) {
            data = await this._loadSqliteTags(filePath);
        } else {
            const loader = new JsonLoader("tags", filePath, this.logger);
            [data] = await loader.load();
        }

        const owners = options.owners ?? null;

        if (owners !== null) {
            const ownerSet = new Set(ArrayUtil.guaranteeArray(owners).map(String));
            data = data.filter(item => ownerSet.has(String(item.owner)));
        }

        data = data.filter(data => this._validTag(data));
        data = ArrayUtil.unique(data, "name");

        let tags;

        {
            const oldDefault = TagTypes.defaults.version;
            TagTypes.defaults.version = Util.first(TagTypes.versions.names);

            tags = data.map(tag => DBImporter._parseTag(tag));

            TagTypes.defaults.version = oldDefault;
        }

        this.tags = tags;
        return tags;
    }

    async _deleteTags(deletedTags, currentTags) {
        let count = 0;

        for (const name of deletedTags) {
            const oldTag = currentTags.get(name);

            this.tracker?.setLabel(`Deleting "${name}"`);

            await this.tagManager
                .delete(oldTag, false, { actor: this.constructor.actor })
                .then(() => count++)
                .catch(err => {
                    this.tracker?.clear();
                    this.logger.error(`Error occured while deleting "${name}":`, err);
                });

            this.tracker?.tick();
        }

        return count;
    }

    async _updateTags(existingTags, importTags, currentTags) {
        let count = 0;

        for (const name of existingTags) {
            const currTag = currentTags.get(name),
                importTag = importTags.get(name);

            this.tracker?.setLabel(`Updating "${name}"`);

            if (!currTag.equals(importTag)) {
                await this.tagManager
                    .updateProps(currTag.name, importTag.getData(), false, { actor: this.constructor.actor })
                    .then(() => count++)
                    .catch(err => {
                        this.tracker?.clear();
                        this.logger.error(`Error occured while updating "${name}":`, err);
                    });
            }

            this.tracker?.tick();
        }

        return count;
    }

    async _addTags(newTags, importTags, currentTags) {
        let count = 0;

        for (const name of newTags) {
            const currentTag = currentTags.get(name),
                importTag = importTags.get(name);

            this.tracker?.setLabel(`Adding "${name}"`);

            if (typeof currentTag === "undefined") {
                await this.tagManager.tag_db.transactionImmediate(async tx => {
                    await this.tagManager
                        ._addPrepared(importTag, tx, { actor: this.constructor.actor })
                        .then(() => count++)
                        .catch(err => {
                            this.tracker?.clear();
                            this.logger.error(`Error occured while adding "${name}":`, err);
                        });
                });
            }

            this.tracker?.tick();
        }

        return count;
    }

    async _fixQuotas() {
        const sizes = {};

        for await (const tag of this.tagManager.fullDump()) {
            sizes[tag.owner] ??= {
                quota: 0,
                count: 0
            };

            sizes[tag.owner].quota += tag.getSize();
            sizes[tag.owner].count++;
        }

        await this.tagManager.tag_db.db.run(DBImporter.maintenanceSql.deleteQuotas);

        const entries = Object.entries(sizes).filter(([, stats]) => stats.count > 0);
        this.tracker?.start(entries.length, "Recalculating quotas...");

        let count = 0;

        for (const [user, stats] of entries) {
            this.tracker?.setLabel(`Quota for "${user}"`);

            await this.tagManager.tag_db.db
                .run(DBImporter.maintenanceSql.insertQuota, {
                    $user: user,
                    $quota: stats.quota,
                    $count: stats.count
                })
                .then(() => count++)
                .catch(err => {
                    this.tracker?.clear();
                    this.logger.error(`Error recalculating quota for user ${user}:`, err);
                });

            this.tracker?.tick();
        }

        this.tracker?.finish();
        this.logger.info(`Recalculated quota for ${count} users.`);
    }

    async _fixUsage() {
        const res = await this.tagManager.tag_db.db.run(DBImporter.maintenanceSql.pruneUsage);
        this.logger.info(`Pruned ${res.changes} usage row(s).`);
    }
}

export default DBImporter;
