import { Buffer } from "node:buffer";

import RevisionManager from "./RevisionManager.js";

import RevisionTargetSpec from "../../../structures/revision/RevisionTargetSpec.js";
import Tag from "../../../structures/tag/Tag.js";

import RevisionOperationTypes from "../../../structures/revision/RevisionOperationTypes.js";

import { getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import TypeTester from "../../../util/TypeTester.js";

import TagError from "../../../errors/TagError.js";

class TagRevisionManager extends RevisionManager {
    static target = "tag";
    static revertAgeLimit = Util.durationMillis.hour;

    static messages = {
        disabled: "Tag revisions are disabled",
        noHistory: "Tag revision history doesn't exist",
        alreadyInState: "Tag is already in the requested state",
        selectedAlreadyInState: "Selected tags are already in the requested state",
        changed: "Tag revision history changed. Request revert again",
        noChanges: "No tag changes to revert",
        duplicateSubject: "Duplicate tag in revert selection"
    };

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
        const spec = new RevisionTargetSpec({
            target: TagRevisionManager.target,
            key: ["name"],
            staticFields: ["registered"],
            trackedFields: ["aliasName", "name", "body", "bin", "owner", "args", "type"],
            liveFields: ["lastEdited"],
            encode: TagRevisionManager.encodeValue,
            decode: TagRevisionManager.decodeValue,
            label: key => key.name
        });

        super(spec, tagManager, TagError);
    }

    getChanges(before, after) {
        const diff = this.getDiff(TagRevisionManager._data(before), TagRevisionManager._data(after));
        return Object.keys(diff);
    }

    async recordCreate(tag, tx = this.db, options) {
        return await super.recordCreate(TagRevisionManager._data(tag), tx, options);
    }

    async recordUpdate(before, after, tx = this.db, options) {
        return await super.recordUpdate(TagRevisionManager._data(before), TagRevisionManager._data(after), tx, options);
    }

    async recordDelete(tag, tx = this.db, options) {
        return await super.recordDelete(TagRevisionManager._data(tag), tx, options);
    }

    async recordRevert(subject, tag, changed, tx = this.db, options) {
        const snapshot = this.getSnapshot(TagRevisionManager._data(tag));
        return await super.recordRevert(subject, snapshot, changed, tx, options);
    }

    async findSubject(name, tx = this.db) {
        return await super.findSubject({ name }, tx);
    }

    makeTag(subject, revision) {
        const data = this.restoreSnapshot(subject, revision);
        return Tag.from(data, true);
    }

    makeRevertedTag(subject, targetRevision, previous) {
        const data = this.getRestoredSnapshot(subject, targetRevision, previous);
        return Tag.from(data, true);
    }

    validateUserRevert(actor, subject, latest, previous, restoredTag) {
        if (!Util.nonemptyString(actor)) {
            throw new TagError("Only moderators can revert this revision");
        }

        if (previous === null && latest.operation !== RevisionOperationTypes.create) {
            throw new TagError("No previous tag state exists");
        }

        const snapshot = restoredTag ?? this.makeTag(subject, latest);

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

    async _buildListQuery(options, tx) {
        options = ObjectUtil.guaranteeObject(options, "name");

        let subjectId = options.subjectId;

        if (Util.nonemptyString(options.name)) {
            const subject = await this.findSubject(options.name, tx);

            if (subject === null) {
                return null;
            }

            subjectId = subject.id;
        }

        return {
            target: this.spec.target,
            actor: options.actor ?? null,
            operation: options.operation ?? null,
            from: options.from ?? null,
            to: options.to ?? null,
            subjectId
        };
    }

    _normalizeSubjectInput(name) {
        return this.manager.checkName(name);
    }

    _getSubjectErrorRef(input, subject) {
        return input ?? subject?.key.name;
    }

    _authorizeGlobalSelection(options) {
        if (!options.mod) {
            throw new TagError("Only moderators can revert by revision ID");
        }
    }

    async _buildRevertItem({ subject, latest, targetRevision, previous, matchedIds }, options, tx) {
        const mod = options.mod ?? false;

        if (!mod && targetRevision.id !== latest.id) {
            throw new TagError("Only moderators can revert to a specific revision");
        }

        const restored = this.makeRevertedTag(subject, targetRevision, previous);

        if (!mod) {
            const reverted = await this.countRevertsOf(targetRevision, tx);

            if (reverted > 0) {
                throw new TagError("This tag edit has already been reverted");
            }

            this.validateUserRevert(options.actor, subject, latest, previous, restored);
        }

        const current = await tx.fetch(subject.key.name),
            changed = this.getChanges(current, restored),
            revision = previous?.subjectIndex ?? targetRevision.subjectIndex ?? targetRevision.id;

        return {
            subject,
            latest,
            targetRevision,
            previous,
            current,
            restored,
            changed,
            hasChanges: !Util.empty(changed),
            revision,
            matchedIds
        };
    }

    _orderRevertItems(items) {
        return [...items.filter(item => item.restored === null), ...items.filter(item => item.restored !== null)];
    }

    async _applyRevertItem(item, options, tx, recheckLive) {
        let current, changed;

        if (recheckLive) {
            current = await tx.fetch(item.subject.key.name);
            changed = this.getChanges(current, item.restored);

            if (Util.empty(changed)) {
                return null;
            }
        } else {
            current = item.current;
            changed = item.changed;
        }

        const revisionOptions = this._buildRevertOptions(item, {
            ...options,
            actor: options.recordActor ?? options.actor
        });

        if (item.restored !== null && current === null) {
            item.restored.setLastEdited();
        }

        const aliases = await this.manager._writeTag(current, item.restored, tx, false);
        await this.recordRevert(item.subject, item.restored, changed, tx, revisionOptions);
        await this.manager._recordAliasUpdates(aliases, tx, revisionOptions);

        return {
            tag: item.restored,
            current,
            target: item.targetRevision,
            previous: item.previous,
            revision: item.revision,
            subject: item.subject,
            matchedIds: item.matchedIds
        };
    }

    _afterRevert(result) {
        for (const item of result.items) {
            this.manager._publishTagNames(item.current, item.tag);
        }

        if (Util.single(result.items) && Util.empty(result.skipped)) {
            const first = Util.first(result.items);
            getLogger().info(`Reverted tag: "${first.subject.key.name}" to revision: ${first.revision}`);
        } else {
            getLogger().info(`Batch reverted ${result.items.length} tag${Util.s(result.items)}.`);
        }
    }
}

export default TagRevisionManager;
