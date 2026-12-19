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

    constructor() {
        this.spec = new RevisionTargetSpec({
            target: Reminder.revisionTarget,
            key: ["user", "id"],
            trackedFields: Reminder.dataProps,
            label: ReminderRevisionManager.getLabel
        });
    }

    get restoreLimit() {
        return getConfig().enableAuditLog ? getConfig().reminderRestoreLimit : 0;
    }

    async recordCreate(row, tx, options) {
        const manager = new RevisionManager(this.spec, tx);
        return await manager.recordCreate(row.getData(), options);
    }

    async recordUpdate(before, after, tx, options) {
        const manager = new RevisionManager(this.spec, tx);
        return await manager.recordUpdate(
            before.getData(),
            after.getData(),
            ReminderRevisionManager._withResync(options)
        );
    }

    async recordDelete(row, tx, options) {
        const manager = new RevisionManager(this.spec, tx);
        return await manager.recordDelete(row.getData(), ReminderRevisionManager._withResync(options));
    }

    async recordRevert(entry, row, tx, options) {
        const manager = new RevisionManager(this.spec, tx),
            snapshot = manager.getSnapshot(row.getData());

        return await manager.recordRevert(entry.subject, snapshot, Object.keys(snapshot), {
            ...options,
            revertOf: entry.id,
            restores: entry.prior.id
        });
    }

    async getDeleted(user, ids, tx) {
        const limit = this.restoreLimit;

        if (limit === 0) {
            throw new ReminderError("Recovery disabled");
        }

        const manager = new RevisionManager(this.spec, tx),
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

    async list(filters, pagination, tx) {
        filters = ObjectUtil.guaranteeObject(filters);

        const { owner, reminder, actor, operation, from, to } = filters,
            query = { target: this.spec.target, keyUser: owner, actor, operation, from, to };

        if (reminder != null) {
            const manager = new RevisionManager(this.spec, tx),
                subject = await manager.findSubject({ user: owner, id: reminder });

            if (subject === null) {
                return { items: [], totalCount: 0 };
            }

            query.subjectId = subject.id;
        }

        const totalCount = await tx.countRevisions(query),
            page = DatabaseUtil.resolvePagination(pagination, ReminderRevisionManager.defaultListLimit),
            items = totalCount === 0 ? [] : await tx.listRevisions({ ...query, ...page });

        return { items, totalCount };
    }

    async getDetail(id, tx) {
        const revision = await tx.fetchRevision(id);

        if (revision === null || revision.target !== this.spec.target) {
            throw new ReminderError("Revision doesn't exist", id);
        }

        const { target, subjectId, subjectIndex } = revision,
            subject = await tx.fetchSubjectById(subjectId),
            previous = await tx.fetchRevisionBySubjectIndex(target, subjectId, subjectIndex - 1);

        const manager = new RevisionManager(this.spec, tx),
            before = manager.restoreSnapshot(subject, previous),
            after = manager.restoreSnapshot(subject, revision),
            diff = manager.diff(before, after);

        const label = this.spec.getLabel(revision.key);
        return { subject, revision, previous, before, after, diff, label };
    }

    static _withResync(options) {
        const resync = { actor: getClient().botId, reason: ReminderReasons.resync };
        return { ...options, resync };
    }

    _restoreSnapshot(manager, entry, user) {
        const { subject, prior } = entry,
            data = manager.restoreSnapshot(subject, prior);

        if (data === null || !this.spec.trackedFields.every(field => Object.hasOwn(data, field))) {
            throw new ReminderError("Incomplete reminder snapshot");
        } else if (!RevisionOperationTypes.has(prior.operation) || prior.operation === RevisionOperationTypes.delete) {
            throw new ReminderError("Invalid predecessor");
        } else if (
            data.user !== user ||
            !Number.isSafeInteger(data.id) ||
            data.id <= 0 ||
            !Util.sameValue(subject.key, prior.key) ||
            !Util.sameValue(prior.key, manager.getKey(data))
        ) {
            throw new ReminderError("Mismatched reminder identity");
        } else if (
            (data.msg !== null && !Util.nonemptyString(data.msg)) ||
            (data.createdAt !== null && !Number.isSafeInteger(data.createdAt))
        ) {
            throw new ReminderError("Invalid reminder snapshot");
        }

        ReminderSchedule.validate(data);
        return new Reminder(data);
    }
}

export default ReminderRevisionManager;
