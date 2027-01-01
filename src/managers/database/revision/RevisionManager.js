import RevisionActors from "../../../structures/revision/RevisionActors.js";
import RevisionOperationTypes from "../../../structures/revision/RevisionOperationTypes.js";

import { getConfig } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import RevisionUtil from "../../../util/RevisionUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";

import RevisionError from "../../../errors/RevisionError.js";

class RevisionManager {
    static defaultListLimit = 10;
    static baselineOperation = RevisionOperationTypes.import;

    static messages = {
        disabled: "Revisions are disabled",
        noHistory: "Revision history doesn't exist",
        alreadyInState: "Subject is already in the requested state",
        selectedAlreadyInState: "Selected subjects are already in the requested state",
        changed: "Revision history changed. Request revert again",
        noChanges: "No changes to revert",
        duplicateSubject: "Duplicate subject in revert selection"
    };

    constructor(specs, manager, ErrorClass = RevisionError) {
        specs = ArrayUtil.guaranteeArray(specs, null, true);

        this.specs = new Map(specs.map(spec => [spec.target, spec]));
        this.spec = Util.single(specs) ? Util.first(specs) : null;
        this.targets = Array.from(this.specs.keys());

        this.manager = manager;
        this.ErrorClass = ErrorClass;
    }

    get db() {
        return this.manager?.fieldName ? this.manager[this.manager.fieldName] : this.manager;
    }

    get enabled() {
        return getConfig().features.auditLog;
    }

    getSpec(target = this.spec?.target) {
        const spec = this.specs.get(target);

        if (typeof spec === "undefined") {
            throw new this.ErrorClass("Unknown revision target", target);
        }

        return spec;
    }

    getLabel(target, key) {
        return this.getSpec(target).getLabel(key);
    }

    getKey(data, target) {
        return this.getSpec(target).getKey(data);
    }

    getStaticSnapshot(data, target) {
        return this.getSpec(target).getStaticSnapshot(data);
    }

    getSnapshot(data, target) {
        return this.getSpec(target).getSnapshot(data);
    }

    restoreSnapshot(subject, revision, target = subject?.target ?? revision?.target) {
        const spec = this.getSpec(target);
        return RevisionUtil.restoreSnapshot(subject, revision, (key, value) => spec.decodeValue(key, value));
    }

    getRestoredSnapshot(subject, targetRevision, previous) {
        if (targetRevision.operation === RevisionOperationTypes.create && previous === null) {
            return null;
        }

        return this.restoreSnapshot(subject, previous ?? targetRevision);
    }

    diff(before, after) {
        return RevisionUtil.diff(before, after);
    }

    getDiff(before, after, target = this.spec?.target) {
        const spec = this.getSpec(target),
            beforeSnapshot = spec.getSnapshot(before),
            afterSnapshot = spec.getSnapshot(after);

        return this.diff(beforeSnapshot, afterSnapshot);
    }

    checkEnabled() {
        if (!this.enabled) {
            throw new this.ErrorClass(this.constructor.messages.disabled);
        }
    }

    async ensureSubject(data, tx = this.db, target = this.spec?.target) {
        const spec = this.getSpec(target),
            key = spec.getKey(data);

        let subject = (await tx.fetchSubject(spec.target, key)) ?? (await tx.fetchInactiveSubject(spec.target, key));

        if (subject === null) {
            subject = await tx.createSubject(spec.target, key, spec.getStaticSnapshot(data));
        }

        return subject;
    }

    async findSubject(key, tx = this.db, target = this.spec?.target) {
        const spec = this.getSpec(target);

        return (
            (await tx.fetchSubject(spec.target, key)) ??
            (await tx.fetchInactiveSubject(spec.target, key)) ??
            (await tx.fetchSubjectByRevisionKey(spec.target, key))
        );
    }

    async fetchRevision(id, tx = this.db) {
        return await tx.fetchRevision(id);
    }

    async fetchRevisionByIndex(subject, subjectIndex, tx = this.db) {
        return await tx.fetchRevisionBySubjectIndex(subject.target, subject.id, subjectIndex);
    }

    async fetchTargetRevision(subject, id, tx = this.db) {
        let revision = await this.fetchRevisionByIndex(subject, id, tx);

        if (revision === null || revision.subjectId !== subject.id) {
            revision = await this.fetchRevision(id, tx);
        }

        if (revision === null || revision.subjectId !== subject.id || revision.target !== subject.target) {
            return null;
        }

        return revision;
    }

    async fetchLatest(subject, tx = this.db) {
        return await tx.fetchLatest(subject.target, subject.id);
    }

    async fetchPrevious(revision, tx = this.db) {
        return await tx.fetchPrevious(revision);
    }

    async countRevertsOf(revision, tx = this.db) {
        return await tx.countRevertsOf(revision);
    }

    async getDetail(id, subjectInput = null, tx = this.db) {
        let subject = null,
            revision = null;

        if (this._hasSubjectInput(subjectInput)) {
            subject = await this.findSubject(subjectInput, tx);

            if (subject === null) {
                throw new this.ErrorClass(
                    this.constructor.messages.noHistory,
                    this._getSubjectErrorRef(subjectInput, null)
                );
            }

            revision = await this.fetchTargetRevision(subject, id, tx);

            if (revision === null) {
                throw new this.ErrorClass("Revision doesn't exist", id);
            }
        } else {
            revision = await this.fetchRevision(id, tx);

            if (revision === null || !this.specs.has(revision.target)) {
                throw new this.ErrorClass("Revision doesn't exist", id);
            }

            subject = await tx.fetchSubjectById(revision.subjectId);
        }

        return await this._buildDetail(subject, revision, tx);
    }

    async list(options, pagination, tx = this.db) {
        const query = await this._buildListQuery(options, tx);

        if (query === null) {
            return { items: [], totalCount: 0 };
        }

        const totalCount = await tx.countRevisions(query);

        if (totalCount === 0) {
            return { items: [], totalCount };
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, this.constructor.defaultListLimit),
            items = await tx.listRevisions({ ...query, limit, offset });

        return { items, totalCount };
    }

    isBaseline(revision) {
        return revision?.operation === RevisionManager.baselineOperation;
    }

    async recordImport(data, tx = this.db, options, target = this.spec?.target) {
        if (!this.enabled) {
            return null;
        }

        const spec = this.getSpec(target),
            subject = await this.ensureSubject(data, tx, spec.target);

        const snapshot = spec.getSnapshot(data),
            changed = Object.keys(snapshot);

        const baseOptions = this._buildBaselineOptions(options);
        return await this._addRevision(
            spec,
            subject,
            RevisionManager.baselineOperation,
            snapshot,
            changed,
            baseOptions,
            tx
        );
    }

    async recordCreate(data, tx = this.db, options, target = this.spec?.target) {
        if (!this.enabled) {
            return null;
        }

        options = this._prepareRecordOptions(options, "create");

        const spec = this.getSpec(target),
            subject = await this.ensureSubject(data, tx, spec.target),
            snapshot = spec.getSnapshot(data),
            changed = RevisionUtil.changedFields(null, snapshot);

        await tx.restoreSubject(subject, spec.getKey(data));

        return await this._addRevision(spec, subject, RevisionOperationTypes.create, snapshot, changed, options, tx);
    }

    async recordUpdate(before, after, tx = this.db, options, target = this.spec?.target) {
        if (!this.enabled) {
            return null;
        }

        options = this._prepareRecordOptions(options, "update");

        const spec = this.getSpec(target),
            oldSnapshot = spec.getSnapshot(before),
            snapshot = spec.getSnapshot(after);

        const changed = RevisionUtil.changedFields(oldSnapshot, snapshot);

        if (Util.empty(changed) && options.resync == null) {
            return null;
        }

        const subject = await this.ensureSubject(before, tx, spec.target);
        await this._ensureBaseline(spec, subject, before, options, tx, oldSnapshot);

        return await this._writeUpdateSnapshot(spec, subject, before, after, snapshot, changed, options, tx);
    }

    async recordDelete(data, tx = this.db, options, target = this.spec?.target) {
        if (!this.enabled) {
            return null;
        }

        options = this._prepareRecordOptions(options, "delete");

        const spec = this.getSpec(target),
            subject = await this.ensureSubject(data, tx, spec.target);

        await this._ensureBaseline(spec, subject, data, options, tx);

        const snapshot = spec.getSnapshot(data),
            changed = Object.keys(snapshot);

        await tx.markSubjectDeleted(subject);

        return await this._addRevision(spec, subject, RevisionOperationTypes.delete, null, changed, options, tx);
    }

    async recordRevert(subject, snapshot, changed, tx = this.db, options) {
        if (!this.enabled) {
            return null;
        }

        options = this._prepareRecordOptions(options, "revert");

        const spec = this.getSpec(subject.target);

        if (snapshot === null) {
            await tx.markSubjectDeleted(subject);
        } else {
            await tx.restoreSubject(subject, spec.getKey(snapshot));
        }

        return await this._addRevision(spec, subject, RevisionOperationTypes.revert, snapshot, changed, options, tx);
    }

    async clear(options, tx = this.db) {
        options = ObjectUtil.guaranteeObject(options);

        if (this._hasSubjectInput(options.subject)) {
            const subject = await this.findSubject(options.subject, tx);

            if (subject === null) {
                return 0;
            }

            options = {
                ...options,
                target: subject.target,
                subjectId: subject.id
            };
        }

        const targets = options.target != null ? [options.target] : this.targets;

        let total = 0;

        for (const target of targets) {
            const res = await tx.clear(target, options);
            total += res.changes ?? 0;
        }

        return total;
    }

    async inspectRevert(request, options) {
        this.checkEnabled();
        options = ObjectUtil.guaranteeObject(options);

        return await this._resolveRevert(request, options, this.db);
    }

    async revert(request, options) {
        this.checkEnabled();
        options = ObjectUtil.guaranteeObject(options);

        const result = await this.db.transactionImmediate(async tx => {
            const plan = await this._resolveRevert(request, options, tx);

            if (!RevisionUtil.matchesExpectedLatest(plan.items, options.expectedLatest)) {
                throw new this.ErrorClass(this.constructor.messages.changed);
            }

            const ordered = this._orderRevertItems(plan.items),
                recheckLive = !Util.single(plan.items);

            const items = [],
                skipped = [...plan.skipped];

            for (const item of ordered) {
                const applied = await this._applyRevertItem(item, options, tx, recheckLive);

                if (applied === null) {
                    skipped.push(this._makeSkippedEntry(item));
                    continue;
                }

                items.push(applied);
            }

            if (Util.empty(items)) {
                throw new this.ErrorClass(this.constructor.messages.noChanges);
            }

            return { items, skipped };
        });

        this._afterRevert(result, options);
        return result;
    }

    _hasSubjectInput(input) {
        return input != null && (typeof input !== "string" || Util.nonemptyString(input));
    }

    _prepareRecordOptions(options) {
        return RevisionUtil.pickOptions(options);
    }

    _buildListQuery(options) {
        options = ObjectUtil.guaranteeObject(options);

        return {
            target: options.target ?? this.spec?.target ?? null,
            actor: options.actor ?? null,
            operation: options.operation ?? null,
            hidden: RevisionUtil.normalizeHidden(options.hidden),
            from: options.from ?? null,
            to: options.to ?? null
        };
    }

    async _buildDetail(subject, revision, tx) {
        const previous = await this.fetchPrevious(revision, tx);

        const before = this.restoreSnapshot(subject, previous, revision.target),
            after = this.restoreSnapshot(subject, revision, revision.target);

        const diff = this.diff(before, after),
            label = this.getLabel(revision.target, revision.key);

        return { subject, revision, previous, before, after, diff, label };
    }

    async _resolveRevert(request, options, tx) {
        let plan;

        if (request.selection != null) {
            plan = await this._resolveSelectionRevert(request.selection, options, tx);
        } else if (request.subjects != null) {
            plan = await this._resolveSubjectsRevert(request.subjects, options, tx);
        } else {
            plan = await this._resolveSingleRevert(request.subject, request.revisionId, options, tx);
        }

        this._prepareRevertPlan(plan, options, tx);
        return plan;
    }

    async _resolveSingleRevert(subjectInput, revisionId, options, tx) {
        const { subject, latest, normalizedInput } = await this._resolveSubjectWithLatest(subjectInput, tx),
            targetRevision = revisionId == null ? latest : await this.fetchTargetRevision(subject, revisionId, tx);

        if (targetRevision === null) {
            throw new this.ErrorClass("Revision doesn't exist", revisionId);
        }

        const previous = revisionId == null ? await this.fetchPrevious(targetRevision, tx) : targetRevision,
            item = await this._buildRevertItem(
                { subject, latest, targetRevision, previous, matchedIds: [targetRevision.id] },
                options,
                tx
            );

        if (!options.allowNoOp && !item.hasChanges) {
            throw new this.ErrorClass(
                this.constructor.messages.alreadyInState,
                this._getSubjectErrorRef(normalizedInput, subject)
            );
        }

        return { items: [item], skipped: [], expectedLatest: { [subject.id]: latest.id } };
    }

    async _resolveSelectionRevert(selection, options, tx) {
        this._authorizeGlobalSelection(options);

        const { revisions, missingIds } = await tx.fetchRevisionsBySelection(selection, this.targets);

        if (!Util.empty(missingIds)) {
            throw new this.ErrorClass("Revision doesn't exist", Util.first(missingIds));
        } else if (Util.empty(revisions)) {
            throw new this.ErrorClass("No matching revisions found");
        }

        const grouped = RevisionUtil.groupBySubject(revisions);

        const items = [],
            skipped = [];

        const expectedLatest = {};

        for (const [subjectId, matched] of grouped) {
            const subject = await tx.fetchSubjectById(subjectId);

            if (subject === null) {
                continue;
            }

            const latest = await this.fetchLatest(subject, tx);

            if (latest === null) {
                continue;
            }

            const targetRevision = Util.first(matched),
                previous = await this.fetchPrevious(targetRevision, tx),
                matchedIds = matched.map(revision => revision.id);

            const item = await this._buildRevertItem(
                { subject, latest, targetRevision, previous, matchedIds },
                options,
                tx
            );

            if (!item.hasChanges) {
                if (!selection.isMultiple && Util.single(grouped)) {
                    throw new this.ErrorClass(
                        this.constructor.messages.alreadyInState,
                        this._getSubjectErrorRef(null, subject)
                    );
                }

                skipped.push(this._makeSkippedEntry(item));
                continue;
            }

            items.push(item);
            expectedLatest[subject.id] = latest.id;
        }

        if (Util.empty(items)) {
            throw new this.ErrorClass(this.constructor.messages.selectedAlreadyInState);
        }

        return { items, skipped, expectedLatest };
    }

    async _resolveSubjectsRevert(subjects, options, tx) {
        const seenSubjects = new Set(),
            items = [];

        const expectedLatest = {};

        for (const subjectInput of subjects) {
            const { subject, latest, normalizedInput } = await this._resolveSubjectWithLatest(subjectInput, tx);

            if (seenSubjects.has(subject.id)) {
                throw new this.ErrorClass(
                    this.constructor.messages.duplicateSubject,
                    this._getSubjectErrorRef(normalizedInput, subject)
                );
            }

            seenSubjects.add(subject.id);

            const previous = await this.fetchPrevious(latest, tx),
                item = await this._buildRevertItem(
                    { subject, latest, targetRevision: latest, previous, matchedIds: [latest.id] },
                    options,
                    tx
                );

            if (!item.hasChanges) {
                throw new this.ErrorClass(
                    this.constructor.messages.alreadyInState,
                    this._getSubjectErrorRef(normalizedInput, subject)
                );
            }

            items.push(item);
            expectedLatest[subject.id] = latest.id;
        }

        return { items, skipped: [], expectedLatest };
    }

    async _resolveSubjectWithLatest(subjectInput, tx) {
        const normalizedInput = this._normalizeSubjectInput(subjectInput),
            subject = await this.findSubject(normalizedInput, tx);

        if (subject === null) {
            throw new this.ErrorClass(
                this.constructor.messages.noHistory,
                this._getSubjectErrorRef(normalizedInput, null)
            );
        }

        const latest = await this.fetchLatest(subject, tx);

        if (latest === null) {
            throw new this.ErrorClass(
                this.constructor.messages.noHistory,
                this._getSubjectErrorRef(normalizedInput, subject)
            );
        }

        return { subject, latest, normalizedInput };
    }

    _buildRevertOptions(item, options) {
        const source = item.previous ?? item.targetRevision;

        return {
            ...options,
            revertOf: item.targetRevision.id,
            restores: item.restored === null ? null : source.id
        };
    }

    _makeSkippedEntry(item) {
        return {
            subject: item.subject,
            label: this.getLabel(item.subject.target, item.subject.key),
            matchedIds: item.matchedIds
        };
    }

    _normalizeSubjectInput(input) {
        return input;
    }

    _getSubjectErrorRef() {
        return undefined;
    }

    _authorizeGlobalSelection() {}

    _buildRevertItem() {
        throw new this.ErrorClass("Not implemented");
    }

    _prepareRevertPlan() {}

    _orderRevertItems(items) {
        return items;
    }

    _applyRevertItem() {
        throw new this.ErrorClass("Not implemented");
    }

    _afterRevert() {}

    _buildBaselineOptions(options) {
        const base = options?.resync ?? options;
        return { ...RevisionUtil.pickOptions(base), actor: RevisionActors.none };
    }

    async _ensureBaseline(spec, subject, data, options, tx, snapshot = null) {
        const latest = await tx.fetchLatest(spec.target, subject.id);

        if (latest !== null && options.resync == null) {
            return;
        }

        const before = latest === null ? null : this.restoreSnapshot(subject, latest, spec.target);

        if (before === null) {
            const baseSnapshot = snapshot ?? spec.getSnapshot(data),
                changed = Object.keys(baseSnapshot);

            const baseOptions = this._buildBaselineOptions(options);
            await this._addRevision(
                spec,
                subject,
                RevisionManager.baselineOperation,
                baseSnapshot,
                changed,
                baseOptions,
                tx
            );
        } else {
            await this._recordUpdateSnapshot(spec, subject, before, data, options.resync, tx);
        }
    }

    async _recordUpdateSnapshot(spec, subject, before, after, options, tx) {
        const oldSnapshot = spec.getSnapshot(before),
            snapshot = spec.getSnapshot(after),
            changed = RevisionUtil.changedFields(oldSnapshot, snapshot);

        if (Util.empty(changed)) {
            return null;
        }

        return await this._writeUpdateSnapshot(spec, subject, before, after, snapshot, changed, options, tx);
    }

    async _writeUpdateSnapshot(spec, subject, before, after, snapshot, changed, options, tx) {
        if (Util.empty(changed)) {
            return null;
        }

        const oldKey = spec.getKey(before),
            key = spec.getKey(after);

        if (!Util.sameValue(oldKey, key)) {
            await tx.updateSubjectKey(subject, key);
            subject.key = key;
        }

        return await this._addRevision(spec, subject, RevisionOperationTypes.update, snapshot, changed, options, tx);
    }

    async _addRevision(spec, subject, operation, snapshot, changed, options, tx) {
        return await tx.addRevision({
            target: spec.target,
            subjectId: subject.id,
            operation,
            actor: options.actor,
            key: snapshot === null ? subject.key : spec.getKey(snapshot),
            changed,
            snapshot,
            revertOf: options.revertOf,
            restores: options.restores,
            reason: options.reason
        });
    }
}

export default RevisionManager;
