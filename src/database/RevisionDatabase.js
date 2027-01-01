import SqlDatabase from "./SqlDatabase.js";

import RevisionActors from "../structures/revision/RevisionActors.js";

import dbFilenames from "./config/dbFilenames.json" assert { type: "json" };

import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import ArrayUtil from "../util/ArrayUtil.js";
import RevisionUtil from "../util/RevisionUtil.js";
import DatabaseUtil from "../util/database/DatabaseUtil.js";
import FileUtil from "../util/misc/FileUtil.js";

import RevisionError from "../errors/RevisionError.js";

const revisionQueryPath = FileUtil.resolve(dbFilenames.queryPath, "revision"),
    revisionMigrationsPath = FileUtil.resolve(dbFilenames.migrationsPath, "revision");

const revisionMigrationsTable = "revision_migrations";

class RevisionDatabase extends SqlDatabase {
    constructor(dbPath, queryPath, options) {
        super(dbPath, queryPath, options);

        this._registerQueryPath(revisionQueryPath);
    }

    async setup(mode) {
        switch (mode) {
            case "load":
                await this.db.migrate({
                    migrationsPath: revisionMigrationsPath,
                    table: revisionMigrationsTable
                });

                break;
            case "create":
                const migrations = await this._loadMigrations(revisionMigrationsPath);
                await this._seedAppliedMigrations(migrations, revisionMigrationsTable);

                break;
        }
    }

    async createSubject(target, key, staticSnapshot) {
        const res = await this.subjectQueries.create.run({
            $target: target,
            $key: JSON.stringify(key),
            $staticSnapshot: JSON.stringify(staticSnapshot),
            $created: Date.now()
        });

        return await this.fetchSubjectById(res.lastID);
    }

    async fetchSubjectById(id) {
        const row = await this.subjectQueries.fetchById.get({
            $id: id
        });

        return RevisionUtil.subject(row);
    }

    async fetchSubject(target, key) {
        const row = await this.subjectQueries.fetch.get({
            $target: target,
            $key: JSON.stringify(key)
        });

        return RevisionUtil.subject(row);
    }

    async fetchSubjectByRevisionKey(target, key) {
        const row = await this.subjectQueries.fetchByRevisionKey.get({
            $target: target,
            $key: JSON.stringify(key)
        });

        return RevisionUtil.subject(row);
    }

    async fetchInactiveSubject(target, key) {
        const row = await this.subjectQueries.fetchInactive.get({
            $target: target,
            $key: JSON.stringify(key)
        });

        return RevisionUtil.subject(row);
    }

    async updateSubjectKey(subject, key) {
        return await this.subjectQueries.updateKey.run({
            $id: subject.id,
            $key: JSON.stringify(key)
        });
    }

    async markSubjectDeleted(subject, deleted = Date.now()) {
        return await this.subjectQueries.markDeleted.run({
            $id: subject.id,
            $deleted: deleted
        });
    }

    async restoreSubject(subject, key) {
        return await this.subjectQueries.restore.run({
            $id: subject.id,
            $key: JSON.stringify(key)
        });
    }

    async addRevision(data) {
        data = ObjectUtil.guaranteeObject(data);

        let actor = typeof data.actor === "string" ? data.actor.trim() : "";

        if (Util.empty(actor)) {
            actor = RevisionActors.unknown;
        }

        const changed = ArrayUtil.guaranteeArray(data.changed, null, true)
            .map(field => (typeof field === "string" ? field.trim() : field))
            .filter(field => Util.nonemptyString(field));

        if (Util.empty(changed)) {
            throw new RevisionError("Revision changed fields cannot be empty");
        }

        const res = await this.revisionQueries.add.run({
            $target: data.target,
            $subjectId: data.subjectId,
            $operation: data.operation,
            $actor: actor,
            $created: data.created ?? Date.now(),
            $key: JSON.stringify(data.key),
            $changed: JSON.stringify(changed),
            $snapshot: data.snapshot == null ? null : JSON.stringify(data.snapshot),
            $revertOf: data.revertOf ?? null,
            $restores: data.restores ?? null,
            $reason: data.reason ?? null
        });

        return await this.fetchRevision(res.lastID);
    }

    async fetchRevision(id) {
        const row = await this.revisionQueries.fetch.get({
            $id: id
        });

        return RevisionUtil.revision(row);
    }

    async fetchRevisionsByIds(ids) {
        if (Util.empty(ids)) {
            return [];
        }

        const rows = await this.revisionQueries.fetchByIds.all({
            $ids: JSON.stringify(ids)
        });

        return RevisionUtil.revision(rows);
    }

    async fetchRevisionsByRange(fromId, toId) {
        if (fromId > toId) {
            [fromId, toId] = [toId, fromId];
        }

        const rows = await this.revisionQueries.fetchRange.all({
            $fromId: fromId,
            $toId: toId
        });

        return RevisionUtil.revision(rows);
    }

    async fetchRevisionsBySelection(selection, targets = null) {
        selection = ObjectUtil.guaranteeObject(selection);

        const ids = selection.ids ?? [],
            ranges = selection.ranges ?? [];

        const targetSet = targets === null ? null : new Set(ArrayUtil.guaranteeArray(targets, null, true)),
            byId = new Map();

        const matchesTarget = revision => targetSet === null || targetSet.has(revision.target);

        const explicit = await this.fetchRevisionsByIds(ids);

        for (const revision of explicit) {
            if (matchesTarget(revision)) {
                byId.set(revision.id, revision);
            }
        }

        const missingIds = ids.filter(id => !byId.has(id));

        for (const { from, to } of ranges) {
            const matched = await this.fetchRevisionsByRange(from, to);

            for (const revision of matched) {
                if (matchesTarget(revision)) {
                    byId.set(revision.id, revision);
                }
            }
        }

        const revisions = Array.from(byId.values()).sort((a, b) => a.id - b.id);
        return { revisions, missingIds };
    }

    async fetchRevisionBySubjectIndex(target, subjectId, subjectIndex) {
        const row = await this.revisionQueries.fetchBySubjectIndex.get({
            $target: target,
            $subjectId: subjectId,
            $subjectIndex: subjectIndex
        });

        return RevisionUtil.revision(row);
    }

    async fetchLatest(target, subjectId) {
        const row = await this.revisionQueries.latest.get({
            $target: target,
            $subjectId: subjectId
        });

        return RevisionUtil.revision(row);
    }

    async fetchPrevious(revision) {
        const row = await this.revisionQueries.previous.get({
            $target: revision.target,
            $subjectId: revision.subjectId,
            $created: revision.created,
            $id: revision.id
        });

        return RevisionUtil.revision(row);
    }

    async countRevisions(options) {
        const row = await this.revisionQueries.count.get(RevisionDatabase._filterParams(options));
        return row.count;
    }

    async listRevisions(options) {
        const { limit, offset } = DatabaseUtil.resolvePagination(options, 10);

        const rows = await this.revisionQueries.list.all({
            ...RevisionDatabase._filterParams(options),
            $limit: limit,
            $offset: offset
        });

        return RevisionUtil.revision(rows);
    }

    async clear(target, options) {
        options = ObjectUtil.guaranteeObject(options);

        const res = await this.revisionQueries.clear.run({
            $target: target,
            $subjectId: options.subjectId ?? null,
            $id: options.id ?? null,
            $fromId: options.fromId ?? null,
            $toId: options.toId ?? null,
            $from: options.from ?? null,
            $to: options.to ?? null
        });

        const isFullClear = [
            options.subjectId,
            options.id,
            options.fromId,
            options.toId,
            options.from,
            options.to
        ].every(value => value == null);

        if (isFullClear && (await this.countRevisions({})) === 0) {
            await this.revisionQueries.resetSequence.run();
        }

        return res;
    }

    async countRevertsOf(revision) {
        const row = await this.revisionQueries.countRevertsOf.get({
            $id: revision.id
        });

        return row.count;
    }

    static _filterParams(options) {
        options = ObjectUtil.guaranteeObject(options);

        const hidden = RevisionUtil.normalizeHidden(options.hidden);

        return {
            $target: options.target ?? null,
            $subjectId: options.subjectId ?? null,
            $keyUser: options.keyUser ?? null,
            $actor: options.actor ?? null,
            $operation: options.operation ?? null,
            $hidden: hidden === null ? null : JSON.stringify(hidden),
            $from: options.from ?? null,
            $to: options.to ?? null
        };
    }
}

export default RevisionDatabase;
