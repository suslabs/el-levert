import DBManager from "./DBManager.js";
import ReminderDatabase from "../../database/ReminderDatabase.js";

import Reminder from "../../structures/Reminder.js";
import CommandContext from "../../structures/command/context/CommandContext.js";
import SnoozePrompt from "../../structures/views/SnoozePrompt.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import DatabaseUtil from "../../util/database/DatabaseUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";
import IntervalLoop from "../../util/misc/IntervalLoop.js";
import IntervalUtil from "../../util/date/IntervalUtil.js";

import ReminderError from "../../errors/ReminderError.js";

class ReminderManager extends DBManager {
    static $name = "reminderManager";
    static loadPriority = 3;

    static defaultListLimit = 5;
    static areWeChecking = false;

    constructor(enabled) {
        super(enabled, "reminder", "remind_db", ReminderDatabase);

        this.sendInterval = Util.normalizeLimit(getConfig().reminderSendInterval);
        this.maxMsgLength = Math.min(getConfig().reminderMsgLimit, DiscordUtil.msgCharLimit - 500);

        this._sendLoop = new IntervalLoop(
            () => this._sendReminders(),
            this.sendInterval,
            err => getLogger().error("Could not send reminders:", err)
        );

        this._lastSentReminders = new Map();
        this._lastSentOccurrences = new Map();
    }

    checkIndex(index, throwErrors = true) {
        let msg, ref;

        if (!Number.isInteger(index) || index < 0) {
            msg = "Invalid reminder index";
            ref = { index };
        }

        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new ReminderError(msg, ref);
                  })()
                : index;
        } else {
            return errored ? [null, msg] : [index, null];
        }
    }

    checkMessage(remMsg, throwErrors = true) {
        let msg, ref;

        if (remMsg == null) {
            return throwErrors ? remMsg : [remMsg, null];
        }

        let oversized;
        remMsg = String(remMsg).trim();

        if (Util.empty(remMsg)) {
            msg = "Invalid reminder message";
        } else if ((oversized = Util.overSizeLimits(remMsg, this.maxMsgLength, 1))) {
            const [chars, lines] = oversized;

            if (chars !== null) {
                msg = `Reminder messages can be at most ${this.maxMsgLength} characters long.`;
                ref = {
                    msgLength: remMsg.length,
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

    async list(options = {}, pagination = {}) {
        options = ObjectUtil.guaranteeObject(options, "user");
        pagination = ObjectUtil.guaranteeObject(pagination, "limit");

        const user = options.user,
            totalCount = await this.remind_db.count(user);

        if (totalCount === 0) {
            return {
                items: [],
                totalCount: 0
            };
        }

        const { limit, offset } = DatabaseUtil.resolvePagination(pagination, ReminderManager.defaultListLimit),
            items = (await this.remind_db.fetch(user, { limit, offset })) ?? [];

        return {
            items,
            totalCount
        };
    }

    async exists(user) {
        if (!this.enabled) {
            return Array.isArray(user) ? user.map(_ => false) : false;
        }

        return await this.remind_db.exists(user);
    }

    async listAll() {
        return await this.remind_db.list();
    }

    async add(user, start, msg, validate = true, interval = null, end = null) {
        if (validate) {
            ReminderManager._validateSchedule(start, interval, end, interval === null);
            msg = this.checkMessage(msg);
        }

        const reminder = new Reminder({
            user,
            start,
            end,
            msg,
            interval
        });
        await this.remind_db.add(reminder);

        const intervalStr = reminder.isRecurring ? ` every ${IntervalUtil.format(reminder.interval)}` : "";
        getLogger().info(
            `Added reminder for user: ${user} starting: ${start}${intervalStr} with message:${LoggerUtil.formatLog(msg)}`
        );

        return reminder;
    }

    async edit(user, index, start = null, interval, validate = true, end) {
        if (validate) {
            index = this.checkIndex(index);
        }

        const result = await this.remind_db.transactionImmediate(async tx => {
            const current = await this._selectReminder(tx, user, index);
            if (current === null) {
                throw new ReminderError("Reminder doesn't exist");
            }

            if (interval === null && current.isRecurring && start === null) {
                start = current.getOccurrence(current.getOccurrenceIndex(Date.now(), true));
            }

            if (typeof end === "undefined") {
                end = interval === null ? null : current.end;
            }

            const nextStart = start ?? current.start,
                nextInterval = typeof interval === "undefined" ? current.interval : interval;

            if (validate) {
                ReminderManager._validateSchedule(nextStart, nextInterval, end, start !== null);
            }

            const edited = current.clone({ start: nextStart, interval: nextInterval, end });
            await tx.update(edited);
            return { current, edited };
        });

        this._clearOccurrence(result.current);
        const { edited } = result;
        getLogger().info(`Updated reminder: ${index} for user: ${user} starting: ${edited.start}.`);
        return edited;
    }

    async snooze(user, target, duration) {
        if (!Number.isSafeInteger(duration) || duration <= 0) {
            throw new ReminderError("Invalid snooze duration", duration);
        }

        const result = await this.remind_db.transactionImmediate(async tx => {
            const { reminder, stored } = await this._getSnoozeTarget(tx, user, target);
            const now = Date.now();

            let updated;
            if (stored && !reminder.isRecurring) {
                updated = reminder.clone({ start: Math.max(reminder.start, now) + duration });
                ReminderManager._validateSchedule(updated.start, updated.interval, updated.end, true);
                await tx.update(updated);
            } else {
                updated = new Reminder({ user, start: now + duration, msg: reminder.msg });
                ReminderManager._validateSchedule(updated.start, updated.interval, updated.end, true);
                await tx.add(updated);
            }

            return { reminder, updated };
        });

        const { reminder, updated } = result;
        if (reminder.id === updated.id) {
            this._clearOccurrence(reminder);
        }

        getLogger().info(`Snoozed reminder for user: ${user} until: ${updated.start}.`);
        return updated;
    }

    async remove(user, index, validate = false) {
        if (validate) {
            index = this.checkIndex(index);
        }

        const removed = await this.remind_db.transactionImmediate(async tx => {
            const current = await this._selectReminder(tx, user, index);
            if (current === null) {
                return null;
            }

            await tx.remove(current);
            return current;
        });

        if (removed !== null) {
            this._clearOccurrence(removed);
            getLogger().info(`Removed reminder: ${index} for user: ${user}.`);
        }

        return removed;
    }

    async removeAll(user) {
        const removed = await this.remind_db.transactionImmediate(async tx => {
            const reminders = await tx.fetch(user);
            if (reminders === null) {
                return [];
            }

            await tx.removeAll(user);
            return reminders;
        });

        for (const reminder of removed) {
            this._clearOccurrence(reminder);
        }

        if (Util.empty(removed)) {
            return false;
        }

        getLogger().info(`Removed all reminders for user: ${user}`);
        return true;
    }

    async getPastReminders(date) {
        const reminders = await this.listAll();

        const now = date ?? Date.now();

        const due = [],
            expired = [];

        for (const reminder of reminders) {
            const idx = reminder.getOccurrenceIndex(now);
            const sent = this._lastSentOccurrences.get(reminder.id);

            if (idx === null) {
                continue;
            } else if (sent?.idx !== idx || !reminder.sameSchedule(sent.reminder)) {
                due.push({ reminder, idx });
            } else if (reminder.getOccurrence(idx, true) === null) {
                expired.push(reminder);
            }
        }

        if (!Util.empty(expired)) {
            await this.remind_db.transactionImmediate(async tx => {
                for (const reminder of expired) {
                    await tx.removeScheduled(reminder);
                }
            });
        }

        for (const reminder of expired) {
            this._clearOccurrence(reminder);
        }

        return due;
    }

    async sendReminder(reminder, idx) {
        const user = await getClient().findUserById(reminder.user);

        if (user === null) {
            await this._completeOccurrence(reminder, idx);
            return;
        }

        const prefix =
            reminder.getOccurrence(idx, true) !== null
                ? "Recurring reminder; next occurrence: "
                : "You set a reminder for ";

        const out = prefix + reminder.format();
        getLogger().info(`Sending reminder to ${DiscordUtil.formatUser(user)}...`);

        const prompt = new SnoozePrompt(reminder, user);
        await prompt.send(new CommandContext({ author: user }), out);

        this._lastSentReminders.set(reminder.user, reminder);
        await this._completeOccurrence(reminder, idx);
    }

    startSendLoop() {
        if (!this.enabled || this._sendLoop.running) {
            return;
        }

        this._sendLoop.start();
        getLogger().info("Started reminder loop.");
    }

    async unload() {
        await this._sendLoop.stop();
        await super.unload();

        this._lastSentReminders.clear();
        this._lastSentOccurrences.clear();
    }

    static _validateSchedule(start, interval, end, requireFuture) {
        if (!Number.isSafeInteger(start) || (requireFuture && start < Date.now())) {
            throw new ReminderError("Invalid start time", start);
        } else if (interval !== null && !IntervalUtil.isValid(interval)) {
            throw new ReminderError("Invalid reminder interval", interval);
        } else if (end !== null && (!Number.isSafeInteger(end) || interval === null || end < start)) {
            throw new ReminderError("Invalid reminder end time", end);
        }
    }

    static _logTime() {
        const elapsed = Benchmark.stopTiming("send_reminders", false);
        getLogger().info(`Sending reminders took ${Util.formatNumber(elapsed)} ms.`);
    }

    async _selectReminder(tx, user, index) {
        const reminders = await tx.fetch(user);
        if (reminders === null) {
            return null;
        }

        const reminder = reminders[index];
        if (typeof reminder === "undefined") {
            throw new ReminderError("Reminder doesn't exist");
        }

        return reminder;
    }

    async _getSnoozeTarget(tx, user, target) {
        if (target instanceof Reminder) {
            if (!Number.isSafeInteger(target.id) || target.id <= 0 || target.user !== user) {
                throw new ReminderError("Reminder doesn't exist");
            }

            const current = await tx.fetchById(target.id);
            if (current !== null && current.user !== user) {
                throw new ReminderError("Reminder doesn't exist");
            }

            return { reminder: current ?? target, stored: current !== null };
        }

        const index = this.checkIndex(target ?? 0);
        const current = await this._selectReminder(tx, user, index);

        if (current !== null) {
            return { reminder: current, stored: true };
        }

        const delivered = this._lastSentReminders.get(user);
        if (typeof delivered === "undefined") {
            throw new ReminderError("No reminders to snooze");
        }

        return { reminder: delivered, stored: false };
    }

    _clearOccurrence(reminder) {
        const sent = this._lastSentOccurrences.get(reminder.id);
        if (typeof sent !== "undefined" && reminder.sameSchedule(sent.reminder)) {
            this._lastSentOccurrences.delete(reminder.id);
        }
    }

    async _completeOccurrence(reminder, idx) {
        const current = await this.remind_db.fetchById(reminder.id);
        if (current === null || !reminder.sameSchedule(current)) {
            return;
        }

        this._lastSentOccurrences.set(reminder.id, { reminder, idx });

        if (reminder.getOccurrence(idx, true) === null) {
            await this.remind_db.removeScheduled(reminder);
            this._clearOccurrence(reminder);
        }
    }

    _sendReminders = async () => {
        Benchmark.startTiming("send_reminders");

        try {
            if (ReminderManager.areWeChecking && getLogger().isDebugEnabled()) {
                const label =
                    this.sendInterval === -1
                        ? "manual"
                        : `${Util.round(this.sendInterval * Util.durationSeconds.milli, 1)}s`;
                getLogger().debug(`Checking reminders... (${label})`);
            }

            const reminders = await this.getPastReminders();

            if (Util.empty(reminders)) {
                ReminderManager.areWeChecking && getLogger().debug("No reminders to send.");
                Benchmark.stopTiming("send_reminders", null);
                return;
            }

            getLogger().info(`Sending ${reminders.length} reminder(s)...`);

            const results = await Promise.allSettled(
                    reminders.map(({ reminder, idx }) => this.sendReminder(reminder, idx))
                ),
                failed = results.find(result => result.status === "rejected");

            if (typeof failed !== "undefined") {
                throw failed.reason;
            }

            ReminderManager._logTime();
        } catch (err) {
            Benchmark.stopTiming("send_reminders", null);
            throw err;
        }
    };
}

export default ReminderManager;
