import RevisionManager from "./RevisionManager.js";

import Reminder from "../../../structures/Reminder.js";
import RevisionTargetSpec from "../../../structures/revision/RevisionTargetSpec.js";

import ReminderReasons from "../../../structures/ReminderReasons.js";
import RevisionOperationTypes from "../../../structures/revision/RevisionOperationTypes.js";

import { getClient, getConfig, getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import DatabaseUtil from "../../../util/database/DatabaseUtil.js";
import ReminderSchedule from "../../../util/date/ReminderSchedule.js";

import ReminderError from "../../../errors/ReminderError.js";

class ReminderRevisionManager {
    static defaultListLimit = 10;

    static getLabel(key) {
        return `${key.user} / reminder ${key.id}`;
    }

    constructor(reminderManager) {
        this.reminderManager = reminderManager;

        this.spec = new RevisionTargetSpec({
            target: Reminder.revisionTarget,
            key: ["user", "id"],
            trackedFields: Reminder.dataProps,
            label: ReminderRevisionManager.getLabel
        });
    }

    get enabled() {
        return getConfig().enableAuditLog;
    }

    get restoreLimit() {
        return this.enabled ? getConfig().reminderRestoreLimit : 0;
    }

    async getDeleted(user, ids, tx) {
        const limit = this.restoreLimit;

        if (limit === 0) {
            throw new ReminderError("Recovery disabled");
        }

        const manager = this._manager(tx),
            rows = await tx.fetchDeleted(user, limit, ids);

        const entries = [];

        for (const row of rows) {
            try {
                const reminder = this._restoreSnapshot(manager, row, user);
                entries.push({ ...row, reminder });
            } catch (err) {
                if (err.name !== "ReminderError") {
                    throw err;
                }

                getLogger().warn(`Unavailable reminder deletion ${row.id}: ${err.message}`);
            }
        }

        return entries;
    }

    async getDetail(id, tx) {
        const revision = await tx.fetchRevision(id);

        if (revision === null || revision.target !== this.spec.target) {
            throw new ReminderError("Revision doesn't exist", id);
        }

        const subject = await tx.fetchSubjectById(revision.subjectId),
            previous = await tx.fetchPrevious(revision);

        const manager = this._manager(tx),
            before = manager.restoreSnapshot(subject, previous),
            after = manager.restoreSnapshot(subject, revision),
            diff = manager.diff(before, after);

        const label = this.spec.getLabel(revision.key);
        return { subject, revision, previous, before, after, diff, label };
    }

    async recordCreate(row, tx, options) {
        return await this._manager(tx).recordCreate(row.getData(), options);
    }

    async recordUpdate(before, after, tx, options) {
        return await this._manager(tx).recordUpdate(
            before.getData(),
            after.getData(),
            ReminderRevisionManager._withResync(options)
        );
    }

    async recordDelete(row, tx, options) {
        return await this._manager(tx).recordDelete(row.getData(), ReminderRevisionManager._withResync(options));
    }

    async recordRevert(entry, row, tx, options) {
        const manager = this._manager(tx),
            snapshot = manager.getSnapshot(row.getData());

        return await manager.recordRevert(entry.subject, snapshot, Object.keys(snapshot), {
            ...options,
            revertOf: entry.id,
            restores: entry.prior.id
        });
    }

    async list(filters, pagination, tx) {
        filters = ObjectUtil.guaranteeObject(filters);

        const { owner, reminder, actor, operation, from, to } = filters,
            query = { target: this.spec.target, keyUser: owner, actor, operation, from, to };

        if (reminder != null) {
            const subject = await this._manager(tx).findSubject({ user: owner, id: reminder });

            if (subject === null) {
                return { items: [], totalCount: 0 };
            }

            query.subjectId = subject.id;
        }

        const totalCount = await tx.countRevisions(query);

        if (totalCount === 0) {
            return { items: [], totalCount };
        }

        const page = DatabaseUtil.resolvePagination(pagination, ReminderRevisionManager.defaultListLimit),
            items = await tx.listRevisions({ ...query, ...page });

        return { items, totalCount };
    }

    static _withResync(options) {
        const resync = { actor: getClient().botId, reason: ReminderReasons.resync };
        return { ...options, resync };
    }

    _manager(tx) {
        return new RevisionManager(this.spec, tx);
    }

    _restoreSnapshot(manager, entry, user) {
        const { subject, prior } = entry,
            data = manager.restoreSnapshot(subject, prior);

        if (data === null || !this.spec.trackedFields.every(field => Object.hasOwn(data, field))) {
            throw new ReminderError("Incomplete reminder snapshot");
        }

        if (!RevisionOperationTypes.has(prior.operation) || prior.operation === RevisionOperationTypes.delete) {
            throw new ReminderError("Invalid predecessor");
        }

        if (data.user !== user || !Number.isSafeInteger(data.id) || data.id <= 0) {
            throw new ReminderError("Mismatched reminder identity");
        }

        if (!Util.sameValue(subject.key, prior.key) || !Util.sameValue(prior.key, manager.getKey(data))) {
            throw new ReminderError("Mismatched reminder identity");
        }

        if (data.msg !== null && !Util.nonemptyString(data.msg)) {
            throw new ReminderError("Invalid reminder snapshot");
        }

        if (data.createdAt !== null && !Number.isSafeInteger(data.createdAt)) {
            throw new ReminderError("Invalid reminder snapshot");
        }

        ReminderSchedule.validate(data);
        return new Reminder(data);
    }
}

export default ReminderRevisionManager;
