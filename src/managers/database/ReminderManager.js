import DBManager from "./DBManager.js";
import ReminderDatabase from "../../database/ReminderDatabase.js";
import ReminderDelivery from "./reminder/ReminderDelivery.js";
import ReminderRevisionManager from "./revision/ReminderRevisionManager.js";

import Reminder from "../../structures/Reminder.js";

import ReminderReasons from "../../structures/ReminderReasons.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import DatabaseUtil from "../../util/database/DatabaseUtil.js";
import ReminderSchedule from "../../util/date/ReminderSchedule.js";

import ReminderError from "../../errors/ReminderError.js";

class ReminderManager extends DBManager {
    static $name = "reminderManager";
    static loadPriority = 3;

    static defaultListLimit = 5;

    constructor(enabled) {
        super(enabled, "reminder", "remind_db", ReminderDatabase);

        this.revisions = new ReminderRevisionManager();

        this.maxMsgLength = Math.min(getConfig().reminderMsgLimit, DiscordUtil.msgCharLimit - 500);

        this.sendInterval = getConfig().reminderSendInterval;
        this.delivery = null;

        this._pending = new Map();
        this._lastDeliveries = new Map();
    }

    get restoreLimit() {
        return this.revisions.restoreLimit;
    }

    get pollingDisabled() {
        return this.sendInterval <= 0;
    }

    checkIndex(idx, throwErrors = true) {
        let msg, ref;

        if (!Number.isSafeInteger(idx) || idx < 0 || idx >= Number.MAX_SAFE_INTEGER) {
            msg = "Invalid reminder index";
            ref = { index: idx };
        }

        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new ReminderError(msg, ref);
                  })()
                : idx;
        } else {
            return errored ? [null, msg] : [idx, null];
        }
    }

    checkMessage(remMsg, throwErrors = true) {
        if (remMsg == null) {
            return throwErrors ? remMsg : [remMsg, null];
        }

        remMsg = String(remMsg).trim();

        let msg, ref;

        let oversized;

        if (Util.empty(remMsg)) {
            msg = "Invalid reminder message.";
        } else if ((oversized = Util.overSizeLimits(remMsg, this.maxMsgLength, 1))) {
            const [chars, lines] = oversized;

            if (chars !== null) {
                msg = `Reminder messages can be at most ${this.maxMsgLength} characters long.`;
                ref = {
                    msgLength: chars,
                    maxLength: this.maxMsgLength
                };
            } else if (lines !== null) {
                msg = "Reminder messages can only contain a single line.";
                ref = {
                    lineCount: lines,
                    maxLines: 1
                };
            }
        }

        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new ReminderError(msg, ref);
                  })()
                : remMsg;
        } else {
            return errored ? [null, msg] : [remMsg, null];
        }
    }

    isDeliveryBlocked(user, now) {
        return this.delivery !== null && this.delivery.refusals.getActive(user, now) !== null;
    }

    info(user, target, now = Date.now()) {
        return this.remind_db.transactionDeferred(tx => this._selectOne(tx, user, target, now));
    }

    async list(options, pagination) {
        options = ObjectUtil.guaranteeObject(options, "user");

        const { user, now } = options,
            reminders = (await this.remind_db.fetch(user, { now })) ?? [];

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, ReminderManager.defaultListLimit),
            items = limit < 0 ? reminders : reminders.slice(offset, offset + limit);

        return { items, totalCount: reminders.length };
    }

    async exists(user) {
        if (!this.enabled) {
            return Array.isArray(user) ? user.map(_ => false) : false;
        }

        return await this.remind_db.exists(user);
    }

    async add(user, intent, msg) {
        msg = this.checkMessage(msg);

        const schedule = ReminderSchedule.resolve(intent),
            reminder = new Reminder({ user, createdAt: intent.now, ...schedule, msg });

        await this.remind_db.transactionImmediate(tx => this._insert(tx, reminder, ReminderReasons.add));

        getLogger().info(`Added reminder for user: ${user} starting: ${reminder.nextAt}.`);
        return reminder;
    }

    async edit(user, target, intent) {
        await this._flushPending(user);

        const result = await this.remind_db.transactionImmediate(async tx => {
            const current = await this._selectOne(tx, user, target, intent.now),
                schedule = ReminderSchedule.resolve(intent, current);

            if (current.sameSchedule(schedule)) {
                return { reminder: current, changed: false };
            }

            const row = current.clone(schedule);
            await this._update(tx, current, row, ReminderReasons.edit);
            return { reminder: row, changed: true };
        });

        if (result.changed) {
            const reminder = result.reminder;
            getLogger().info(`Updated reminder: ${reminder.id} for user: ${user} starting: ${reminder.nextAt}.`);
        }

        return result;
    }

    async snooze(user, target, duration) {
        if (!Number.isSafeInteger(duration) || duration <= 0) {
            throw new ReminderError("Invalid snooze duration", duration);
        }

        await this._flushPending(user);

        const result = await this.remind_db.transactionImmediate(async tx => {
            const now = Date.now(),
                { reminder, delivery } = await this._getSnoozeTarget(tx, user, target, now);

            const pending = delivery === null ? reminder.getPendingTime(now) : now,
                start = Math.max(pending, now) + duration;

            const schedule = ReminderSchedule.resolve({ start, now });

            if (delivery === null && !reminder.isRecurring) {
                const updated = reminder.clone(schedule);
                await this._update(tx, reminder, updated, ReminderReasons.snooze);
                return { reminder: updated, recurring: false, delivery };
            }

            let nextRegularAt;

            if (delivery === null) {
                const idx = reminder.getDueIndex(pending);
                nextRegularAt = await this._advance(tx, reminder, idx, { actor: user, reason: ReminderReasons.snooze });
            } else if (reminder.isRecurring) {
                nextRegularAt = await this._getContinuation(tx, delivery, now);
            }

            const copy = new Reminder({ user, createdAt: now, ...schedule, msg: reminder.msg });
            await this._insert(tx, copy, ReminderReasons.snooze);

            const result = { reminder: copy, recurring: reminder.isRecurring, delivery };

            if (reminder.isRecurring) {
                result.nextRegularAt = nextRegularAt;
            }

            return result;
        });

        const { delivery, ...snoozed } = result;

        if (delivery !== null) {
            await this._consumeDelivery(user, delivery, target === null);
        }

        getLogger().info(`Snoozed reminder for user: ${user} until: ${snoozed.reminder.start}.`);
        return snoozed;
    }

    async skip(user, target) {
        await this._flushPending(user);

        const result = await this.remind_db.transactionImmediate(async tx => {
            const now = Date.now(),
                isDelivery = target !== null && typeof target.reminder !== "undefined";

            let row;

            if (isDelivery) {
                const delivered = target.reminder;

                if (delivered.user !== user || !Number.isSafeInteger(delivered.id) || delivered.id <= 0) {
                    throw new ReminderError("Reminder doesn't exist");
                }

                row = await tx.fetchById(delivered.id);

                if (row === null || !ReminderManager._matchesDelivery(row, delivered)) {
                    throw new ReminderError("Reminder changed");
                }
            } else {
                row = await this._selectOne(tx, user, target, now);
            }

            if (!row.isRecurring) {
                throw new ReminderError("Only recurring reminders can be skipped");
            }

            let skipAt, idx;

            if (isDelivery) {
                const pending = row.getPendingTime(now);

                if (pending > target.at) {
                    skipAt = pending;
                    idx = row.getDueIndex(pending);
                } else {
                    const deliveredIdx = row.getDueIndex(target.at);
                    idx = deliveredIdx === null ? null : deliveredIdx + 1;
                    skipAt = idx === null ? null : row.getOccurrence(idx);
                }

                if (skipAt === null) {
                    throw new ReminderError("No upcoming occurrence to skip");
                }
            } else {
                skipAt = row.getPendingTime(now);
                idx = row.getDueIndex(skipAt);
            }

            const nextAt = await this._advance(tx, row, idx, { actor: user, reason: ReminderReasons.skip }),
                updated = nextAt === null ? row : row.clone({ nextAt });

            return {
                reminder: updated,
                skippedAt: skipAt,
                nextAt,
                ended: nextAt === null,
                delivery: isDelivery ? target : null
            };
        });

        const { delivery, ...skipped } = result;

        if (delivery !== null) {
            await this._consumeDelivery(user, delivery, false);
        }

        getLogger().info(`Skipped reminder occurrence for user: ${user} at: ${skipped.skippedAt}.`);
        return skipped;
    }

    async remove(user, targets) {
        await this._flushPending(user);

        const removed = await this.remind_db.transactionImmediate(async tx => {
            const rows = await this._select(tx, user, targets, Date.now()),
                deletionIds = await this._recordDeletes(tx, rows, ReminderReasons.remove);

            for (const row of rows) {
                const result = await tx.remove(row);
                ReminderManager._requireChanges(result);
            }

            return { items: rows, deletionIds };
        });

        if (!Util.empty(removed.items)) {
            getLogger().info(`Removed ${removed.items.length} reminder${Util.s(removed.items)} for user: ${user}.`);
        }

        return removed;
    }

    async removeAll(user, expectedIds) {
        await this._flushPending(user);

        const removed = await this.remind_db.transactionImmediate(async tx => {
            const rows = (await tx.fetch(user)) ?? [],
                ids = rows.map(row => row.id);

            if (!ArrayUtil.sameElements(ids, expectedIds, false)) {
                throw new ReminderError("Reminders changed");
            }

            const deletionIds = await this._recordDeletes(tx, rows, ReminderReasons.removeAll);

            const result = await tx.removeAll(user);
            ReminderManager._requireChanges(result, rows.length);
            return { count: result.changes, deletionIds };
        });

        getLogger().info(`Removed all reminders for user: ${user}`);
        return removed;
    }

    async listDeleted(user) {
        const entries = await this.remind_db.transactionDeferred(tx => this.revisions.getDeleted(user, null, tx));
        return entries.map(entry => ({ id: entry.id, deletedAt: entry.deletedAt, reminder: entry.reminder }));
    }

    async restore(user, targets, options) {
        options = ObjectUtil.guaranteeObject(options);

        const now = options.now ?? Date.now(),
            at = options.at ?? null;

        if (at !== null && !Util.single(targets)) {
            throw new ReminderError("Invalid replacement time");
        }

        return await this.remind_db.transactionImmediate(async tx => {
            const ids = targets.map(target => target.id),
                entries = await this.revisions.getDeleted(user, ids, tx),
                available = new Map(entries.map(entry => [entry.id, entry]));

            const batch = targets.map(target => {
                const { idx, id } = target,
                    entry = available.get(id),
                    ref = typeof idx === "undefined" ? null : idx + 1;

                if (typeof entry === "undefined") {
                    throw new ReminderError("Deleted reminder unavailable", ref);
                }

                available.delete(id);

                try {
                    const msg = this.checkMessage(entry.reminder.msg);

                    const row = ReminderSchedule.restore(entry.reminder, now, at);
                    row.msg = msg;

                    return { entry, row };
                } catch (err) {
                    if (err.name === "ReminderError") {
                        err.ref = ref;
                    }

                    throw err;
                }
            });

            for (const { entry, row } of batch) {
                await tx.add(row);
                await this.revisions.recordRevert(entry, row, tx, { actor: user, reason: ReminderReasons.restore });
            }

            return batch.map(item => item.row);
        });
    }

    audit(filters, pagination) {
        return this.remind_db.transactionDeferred(tx => this.revisions.list(filters, pagination, tx));
    }

    auditDetail(id) {
        return this.remind_db.transactionDeferred(tx => this.revisions.getDetail(id, tx));
    }

    startSendLoop() {
        if (!this.enabled || this.pollingDisabled || this.delivery !== null) {
            return;
        }

        this.delivery = new ReminderDelivery(this);
        this.delivery.start();
    }

    async getPastReminders(now = Date.now()) {
        for (const entry of this._pending.values()) {
            try {
                await this._complete(entry);
            } catch (err) {
                getLogger().error("Could not complete reminder:", err);
            }
        }

        const rows = await this.remind_db.list(now),
            due = [];

        for (const reminder of rows) {
            const idx = reminder.getDueIndex(now);

            if (idx !== null && !this._pending.has(reminder.id)) {
                due.push({ reminder, idx });
            }
        }

        return due;
    }

    async isCurrent(reminder, idx) {
        const current = await this.remind_db.fetchById(reminder.id);
        return (
            current !== null &&
            current.user === reminder.user &&
            current.sameSchedule(reminder) &&
            current.getDueIndex(Date.now()) === idx &&
            !this._pending.has(reminder.id)
        );
    }

    async completeOccurrence(reminder, idx, delivery) {
        const reason = delivery === null ? ReminderReasons.unavailable : ReminderReasons.delivered,
            entry = { reminder, idx, reason };

        this._pending.set(reminder.id, entry);

        if (delivery !== null) {
            const last = this._lastDeliveries.get(reminder.user);

            if (typeof last === "undefined" || BigInt(last.messageId) < BigInt(delivery.messageId)) {
                const at = reminder.getOccurrence(idx);
                this._lastDeliveries.set(reminder.user, { ...delivery, reminder, at });
            }
        }

        await this._complete(entry);
    }

    async unload() {
        await this.delivery?.stop();
        this.delivery = null;

        await this._flushPending();
        await super.unload();

        this._lastDeliveries.clear();
    }

    static _requireChanges(result, expected = 1) {
        if (result.changes !== expected) {
            throw new ReminderError("Reminder write failed");
        }
    }

    static _matchesDelivery(row, reminder) {
        return (
            row !== null &&
            row.user === reminder.user &&
            row.start === reminder.start &&
            row.interval === reminder.interval
        );
    }

    async _select(tx, user, targets, now) {
        if (Util.empty(targets)) {
            return [];
        }

        const live = typeof Util.first(targets).id === "undefined",
            rows = live ? await tx.fetch(user, { now }) : null;

        if (live && rows === null) {
            return [];
        }

        const selected = [];

        for (const { idx, id, expected } of targets) {
            const row = live ? rows[idx] : await tx.fetchById(id);

            if (row == null || row.user !== user) {
                throw new ReminderError("Reminder doesn't exist", idx + 1);
            } else if (typeof expected !== "undefined" && !row.sameSchedule(expected)) {
                throw new ReminderError("Reminder changed", idx + 1);
            }

            selected.push(row);
        }

        return selected;
    }

    async _selectOne(tx, user, target, now) {
        const row = Util.first(await this._select(tx, user, [target], now));

        if (typeof row === "undefined") {
            throw new ReminderError("Reminder doesn't exist", target.idx + 1);
        }

        return row;
    }

    async _getSnoozeTarget(tx, user, target, now) {
        if (target !== null && !target.reminder) {
            const reminder = await this._selectOne(tx, user, target, now);
            return { reminder, delivery: null };
        }

        const delivery = target ?? this._lastDeliveries.get(user);

        if (typeof delivery !== "undefined") {
            const reminder = delivery.reminder;

            if (reminder.user !== user || !Number.isSafeInteger(reminder.id) || reminder.id <= 0) {
                throw new ReminderError("Reminder doesn't exist");
            }

            return { reminder, delivery };
        }

        const rows = await tx.fetch(user, { now, limit: 1 });

        if (rows === null) {
            throw new ReminderError("No reminders to snooze");
        }

        return { reminder: Util.first(rows), delivery: null };
    }

    async _getContinuation(tx, delivery, now) {
        const { reminder, at } = delivery,
            row = await tx.fetchById(reminder.id);

        if (!ReminderManager._matchesDelivery(row, reminder)) {
            return null;
        }

        const pending = row.getPendingTime(now);

        if (pending > at) {
            return pending;
        }

        const idx = row.getDueIndex(at);
        return idx === null ? null : row.getOccurrence(idx + 1);
    }

    async _consumeDelivery(user, delivery, shortcut) {
        const last = this._lastDeliveries.get(user);

        if (last?.messageId === delivery.messageId) {
            this._lastDeliveries.delete(user);
        }

        if (shortcut && delivery.sessionId != null) {
            const session = getClient().interactionHandler.getSession(delivery.sessionId);
            await session?.view.destroy(true);
        }
    }

    async _insert(tx, row, reason) {
        await tx.add(row);
        await this.revisions.recordCreate(row, tx, { actor: row.user, reason });
    }

    async _update(tx, before, after, reason) {
        const result = await tx.update(after);
        ReminderManager._requireChanges(result);
        await this.revisions.recordUpdate(before, after, tx, { actor: after.user, reason });
    }

    async _recordDeletes(tx, rows, reason) {
        const ids = [];

        for (const row of rows.toReversed()) {
            const revision = await this.revisions.recordDelete(row, tx, { actor: row.user, reason });

            if (revision !== null) {
                ids.push(revision.id);
            }
        }

        return ids.reverse();
    }

    async _advance(tx, row, idx, options) {
        const successor = row.getOccurrence(idx + 1);

        if (successor === null) {
            const result = await tx.removeScheduled(row);
            ReminderManager._requireChanges(result);
            await this.revisions.recordDelete(row, tx, options);
        } else {
            const result = await tx.advance(row, successor);
            ReminderManager._requireChanges(result);

            const advanced = row.clone({ nextAt: successor });
            await this.revisions.recordUpdate(row, advanced, tx, options);
        }

        return successor;
    }

    async _flushPending(user) {
        for (const entry of this._pending.values()) {
            if (typeof user === "undefined" || entry.reminder.user === user) {
                await this._complete(entry);
            }
        }
    }

    async _complete(entry) {
        const { reminder, idx, reason } = entry;

        await this.remind_db.transactionImmediate(async tx => {
            const current = await tx.fetchById(reminder.id);

            if (!ReminderManager._matchesDelivery(current, reminder)) {
                return;
            }

            const at = current.getOccurrence(idx);

            if (at !== null && at >= current.nextAt) {
                await this._advance(tx, current, idx, { actor: getClient().botId, reason });
            }
        });

        if (this._pending.get(reminder.id) === entry) {
            this._pending.delete(reminder.id);
        }
    }
}

export default ReminderManager;
