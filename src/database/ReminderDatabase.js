import RevisionDatabase from "./RevisionDatabase.js";

import Reminder from "../structures/Reminder.js";

import ReminderReasons from "../structures/ReminderReasons.js";
import RevisionOperationTypes from "../structures/revision/RevisionOperationTypes.js";

import Util from "../util/Util.js";
import ObjectUtil from "../util/ObjectUtil.js";
import RevisionUtil from "../util/RevisionUtil.js";
import DatabaseUtil from "../util/database/DatabaseUtil.js";

class ReminderDatabase extends RevisionDatabase {
    static scheduleProps = ["id", "user", "start", "nextAt", "end", "interval"];

    constructor(dbPath, queryPath, options) {
        options = ObjectUtil.guaranteeObject(options);

        const customFunctions = new Map(options.customFunctions);

        super(dbPath, queryPath, {
            ...options,
            customFunctions
        });
    }

    async exists(user) {
        return await DatabaseUtil.exists(user, this.queries.exists, this.queries.existsMultiple, "user");
    }

    async fetch(user, options) {
        options = ObjectUtil.guaranteeObject(options, "limit");
        const { limit, offset } = DatabaseUtil.resolvePagination(options, -1);

        const rows = await this.queries.fetch.all({ $user: user });

        if (Util.empty(rows)) {
            return null;
        }

        const reminders = this._sortReminders(rows, options.now);

        if (limit < 0 && offset === 0) {
            return reminders;
        }

        return reminders.slice(offset, limit < 0 ? undefined : offset + limit);
    }

    async fetchById(id) {
        const row = await this.queries.fetchById.get({
            $id: id
        });

        return DatabaseUtil.rowEntity(row, Reminder);
    }

    async fetchDeleted(user, limit, ids = null) {
        const rows = await this.queries.fetchDeleted.all({
            $target: Reminder.revisionTarget,
            $operation: RevisionOperationTypes.delete,
            $remove: ReminderReasons.remove,
            $removeAll: ReminderReasons.removeAll,
            $user: user,
            $limit: limit,
            $ids: ids === null ? null : JSON.stringify(ids)
        });

        return rows.map(row => {
            const { deletionId, deletedAt, priorId, priorKey, priorOperation, priorSnapshot, ...subject } = row;

            const prior = RevisionUtil.revision({
                id: priorId,
                key: priorKey,
                operation: priorOperation,
                snapshot: priorSnapshot
            });

            return { id: deletionId, deletedAt, subject: RevisionUtil.subject(subject), prior };
        });
    }

    async add(reminder) {
        const data = reminder.getData("$", true, ["user", "createdAt", "start", "nextAt", "end", "msg", "interval"]),
            result = await this.queries.add.run(data);

        reminder.id = result.lastID;
        return result;
    }

    async update(reminder) {
        return await this.queries.update.run(reminder.getData("$", true, ReminderDatabase.scheduleProps));
    }

    async advance(reminder, successor) {
        return await this.queries.advance.run({
            ...reminder.getData("$", true, ReminderDatabase.scheduleProps),
            $successor: successor
        });
    }

    async remove(reminder) {
        return await this.queries.remove.run({
            $id: reminder.id,
            $user: reminder.user
        });
    }

    async removeScheduled(reminder) {
        return await this.queries.removeScheduled.run(reminder.getData("$", true, ReminderDatabase.scheduleProps));
    }

    async removeAll(user) {
        return await this.queries.removeAll.run({
            $user: user
        });
    }

    async list(now) {
        const rows = await this.queries.list.all();
        return this._sortReminders(rows, now);
    }

    _sortReminders(rows, now = Date.now()) {
        const reminders = DatabaseUtil.rowEntity(rows, Reminder);

        reminders.sort((a, b) => a.getPendingTime(now) - b.getPendingTime(now) || a.id - b.id);
        return reminders;
    }
}

export default ReminderDatabase;
