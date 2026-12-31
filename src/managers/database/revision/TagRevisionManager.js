import { Buffer } from "node:buffer";

import RevisionManager from "./RevisionManager.js";

import RevisionTargetSpec from "../../../structures/revision/RevisionTargetSpec.js";
import Tag from "../../../structures/tag/Tag.js";

import RevisionOperationTypes from "../../../structures/revision/RevisionOperationTypes.js";

import { getConfig } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import TypeTester from "../../../util/TypeTester.js";
import RevisionUtil from "../../../util/RevisionUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";

import TagError from "../../../errors/TagError.js";

class TagRevisionManager {
    static target = "tag";
    static defaultListLimit = 10;

    static revertAgeLimit = Util.durationMillis.hour;

    static encodeValue(field, value) {
        switch (field) {
            case "type":
                if (typeof value?.toNumber === "function") {
                    return value.toNumber();
                } else if (typeof value === "number") {
                    return value;
                } else if (TypeTester.isTypedArray(value)) {
                    return Util.bytesToNumber(value);
                }

                return value;
            case "bin":
                if (TypeTester.isTypedArray(value)) {
                    return ArrayUtil.toBuffer(value).toString("base64");
                }

                return value;
            default:
                return value;
        }
    }

    static decodeValue(field, value) {
        switch (field) {
            case "type":
                return typeof value === "number" ? Util.numberToBytes(value) : Util.hexToBytes(value ?? "00");
            case "bin":
                return value == null ? null : Buffer.from(value, "base64");
            default:
                return value ?? Tag.defaultValues[field] ?? value;
        }
    }

    constructor(tagManager) {
        this.tagManager = tagManager;

        this.spec = new RevisionTargetSpec({
            target: this.constructor.target,
            key: ["name"],
            staticFields: ["registered"],
            trackedFields: ["aliasName", "name", "body", "bin", "owner", "args", "type"],
            liveFields: ["lastEdited"],
            encode: this.constructor.encodeValue,
            decode: this.constructor.decodeValue,
            label: key => key.name
        });
    }

    get enabled() {
        return getConfig().enableAuditLog;
    }

    getKey(name) {
        return {
            name
        };
    }

    getChanges(before, after, tx) {
        const manager = this._manager(tx);

        const oldSnapshot = manager.getSnapshot(TagRevisionManager._data(before)),
            newSnapshot = manager.getSnapshot(TagRevisionManager._data(after));

        return Object.keys(manager.diff(oldSnapshot, newSnapshot));
    }

    async getDetail(id, tagName, tx = this.tagManager.tag_db) {
        let revision = null,
            subject = null;

        if (Util.nonemptyString(tagName)) {
            subject = await this.findSubject(tagName, tx);

            if (subject === null) {
                throw new TagError("Tag revision history doesn't exist", tagName);
            }

            revision = await this.fetchRevisionByIndex(subject, id, tx);

            if (revision === null) {
                revision = await this.fetchRevision(id, tx);
            }

            if (revision === null || revision.subjectId !== subject.id || revision.target !== this.spec.target) {
                throw new TagError("Revision doesn't exist", id);
            }
        } else {
            revision = await this.fetchRevision(id, tx);

            if (revision === null || revision.target !== this.spec.target) {
                throw new TagError("Revision doesn't exist", id);
            }

            subject = await tx.fetchSubjectById(revision.subjectId);
        }

        const previous = await this.fetchPrevious(revision, tx);
        const manager = this._manager(tx);

        const before = manager.restoreSnapshot(subject, previous),
            after = manager.restoreSnapshot(subject, revision);

        const diff = manager.diff(before, after);

        return {
            subject,
            revision,
            previous,
            before,
            after,
            diff,
            label: this.spec.getLabel(revision.key)
        };
    }

    async recordCreate(tag, tx, options) {
        return await this._manager(tx).recordCreate(TagRevisionManager._data(tag), RevisionUtil.pickOptions(options));
    }

    async recordUpdate(before, after, tx, options) {
        return await this._manager(tx).recordUpdate(
            TagRevisionManager._data(before),
            TagRevisionManager._data(after),
            RevisionUtil.pickOptions(options)
        );
    }

    async recordDelete(tag, tx, options) {
        return await this._manager(tx).recordDelete(TagRevisionManager._data(tag), RevisionUtil.pickOptions(options));
    }

    async recordRevert(subject, tag, changed, tx, options) {
        const manager = this._manager(tx),
            snapshot = manager.getSnapshot(TagRevisionManager._data(tag));

        return await manager.recordRevert(subject, snapshot, changed, RevisionUtil.pickOptions(options));
    }

    async findSubject(name, tx = this.tagManager.tag_db) {
        return await this._manager(tx).findSubject(this.getKey(name));
    }

    async fetchRevision(id, tx = this.tagManager.tag_db) {
        return await tx.fetchRevision(id);
    }

    async fetchRevisionByIndex(subject, subjectIndex, tx = this.tagManager.tag_db) {
        return await tx.fetchRevisionBySubjectIndex(this.spec.target, subject.id, subjectIndex);
    }

    async fetchLatest(subject, tx = this.tagManager.tag_db) {
        return await tx.fetchLatest(this.spec.target, subject.id);
    }

    async fetchPrevious(revision, tx = this.tagManager.tag_db) {
        return await tx.fetchPrevious(revision);
    }

    async countRevertsOf(revision, tx = this.tagManager.tag_db) {
        return await tx.countRevertsOf(revision);
    }

    async list(options, pagination, tx = this.tagManager.tag_db) {
        options = ObjectUtil.guaranteeObject(options, "name");

        let subjectId = options.subjectId;

        if (Util.nonemptyString(options.name)) {
            const subject = await this.findSubject(options.name, tx);

            if (subject === null) {
                return {
                    items: [],
                    totalCount: 0
                };
            }

            subjectId = subject.id;
        }

        const queryOpts = {
            target: this.spec.target,
            actor: options.actor ?? null,
            operation: options.operation ?? null,
            from: options.from ?? null,
            to: options.to ?? null,
            subjectId
        };

        const totalCount = await tx.countRevisions(queryOpts);

        if (totalCount === 0) {
            return {
                items: [],
                totalCount: 0
            };
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, TagRevisionManager.defaultListLimit);

        const items = await tx.listRevisions({
            ...queryOpts,
            limit,
            offset
        });

        return {
            items,
            totalCount
        };
    }

    async clear(options, tx = this.tagManager.tag_db) {
        options = ObjectUtil.guaranteeObject(options);

        if (Util.nonemptyString(options.subject)) {
            const subject = await this.findSubject(options.subject, tx);

            if (subject === null) {
                return 0;
            }

            options = {
                ...options,
                subjectId: subject.id
            };
        }

        const result = await this._manager(tx).clear(options);
        return result.changes ?? 0;
    }

    makeTag(subject, revision, tx = this.tagManager.tag_db) {
        const data = this._manager(tx).restoreSnapshot(subject, revision);
        return Tag.from(data, true);
    }

    validateUserRevert(actor, subject, latest, previous, restoredTag, tx = this.tagManager.tag_db) {
        if (!Util.nonemptyString(actor)) {
            throw new TagError("Only moderators can revert this revision");
        }

        if (previous === null && latest.operation !== RevisionOperationTypes.create) {
            throw new TagError("No previous tag state exists");
        }

        const snapshot = restoredTag ?? this.makeTag(subject, latest, tx);

        if (latest.operation === RevisionOperationTypes.revert) {
            throw new TagError("This tag edit has already been reverted");
        }

        if (snapshot?.owner !== actor) {
            throw new TagError("You can only revert your own tags");
        }

        if (latest.actor !== actor) {
            throw new TagError("You can only revert your own actions");
        }

        if (Date.now() - latest.created > this.constructor.revertAgeLimit) {
            throw new TagError("This tag edit is too old to revert");
        }
    }

    static _data(tag) {
        tag = Tag.from(tag, true);

        if (tag === null) {
            return null;
        }

        const data = tag.getData();

        if (tag.isBinary) {
            data.body = null;
        }

        return data;
    }

    _manager(tx) {
        return new RevisionManager(this.spec, tx);
    }
}

export default TagRevisionManager;
