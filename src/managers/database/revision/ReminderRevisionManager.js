import RevisionManager from "./RevisionManager.js";

import Reminder from "../../../structures/Reminder.js";
import RevisionTargetSpec from "../../../structures/revision/RevisionTargetSpec.js";

import ReminderReasons from "../../../structures/ReminderReasons.js";
import RevisionOperationTypes from "../../../structures/revision/RevisionOperationTypes.js";

import { getClient, getConfig, getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import ReminderSchedule from "../../../util/date/ReminderSchedule.js";

import ReminderError from "../../../errors/ReminderError.js";

class ReminderRevisionManager extends RevisionManager {
    static getLabel(key) {
        return `${key.user} / reminder ${key.id}`;
    }

    constructor(reminderManager) {
        const spec = new RevisionTargetSpec({
            target: Reminder.revisionTarget,
            key: ["user", "id"],
            trackedFields: Reminder.dataProps,
            label: ReminderRevisionManager.getLabel
        });

        super(spec, reminderManager, ReminderError);
    }

    get restoreLimit() {
        return this.enabled ? getConfig().reminders.restoreLimit : 0;
    }

    async getDeleted(user, ids, tx = this.db) {
        const limit = this.restoreLimit;

        if (limit === 0) {
            throw new ReminderError("Recovery disabled");
        }

        const rows = await tx.fetchDeleted(user, limit, ids),
            entries = [];

        for (const row of rows) {
            try {
                const reminder = this._restoreSnapshot(row, user);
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

    async recordCreate(row, tx = this.db, options) {
        return await super.recordCreate(row.getData(), tx, options);
    }

    async recordUpdate(before, after, tx = this.db, options) {
        return await super.recordUpdate(before.getData(), after.getData(), tx, options);
    }

    async recordDelete(row, tx = this.db, options) {
        return await super.recordDelete(row.getData(), tx, options);
    }

    async recordRestore(entry, row, tx = this.db, options) {
        const snapshot = this.getSnapshot(row.getData());

        return await super.recordRevert(entry.subject, snapshot, Object.keys(snapshot), tx, {
            ...options,
            revertOf: entry.id,
            restores: entry.prior.id
        });
    }

    _prepareRecordOptions(options, operation) {
        options = super._prepareRecordOptions(options, operation);

        if (["update", "delete"].includes(operation)) {
            options.resync = { actor: getClient().botId, reason: ReminderReasons.resync };
        }

        return options;
    }

    async _buildListQuery(filters, tx) {
        filters = ObjectUtil.guaranteeObject(filters);

        const { owner, reminder, actor, operation, from, to } = filters,
            query = { target: this.spec.target, keyUser: owner, actor, operation, from, to };

        if (reminder != null) {
            const subject = await this.findSubject({ user: owner, id: reminder }, tx);

            if (subject === null) {
                return null;
            }

            query.subjectId = subject.id;
        }

        return query;
    }

    _restoreSnapshot(entry, user) {
        const { subject, prior } = entry,
            data = this.restoreSnapshot(subject, prior);

        if (data === null || !this.spec.trackedFields.every(field => Object.hasOwn(data, field))) {
            throw new ReminderError("Incomplete reminder snapshot");
        }

        if (!RevisionOperationTypes.has(prior.operation) || prior.operation === RevisionOperationTypes.delete) {
            throw new ReminderError("Invalid predecessor");
        }

        if (data.user !== user || !Number.isSafeInteger(data.id) || data.id <= 0) {
            throw new ReminderError("Mismatched reminder identity");
        }

        if (!Util.sameValue(subject.key, prior.key) || !Util.sameValue(prior.key, this.getKey(data))) {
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
