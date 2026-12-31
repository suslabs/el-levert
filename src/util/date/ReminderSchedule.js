import Util from "../Util.js";
import ObjectUtil from "../ObjectUtil.js";
import DateUtil from "./DateUtil.js";
import IntervalUtil from "./IntervalUtil.js";

import ReminderError from "../../errors/ReminderError.js";

const ReminderSchedule = Object.freeze({
    minInterval: Util.durationMillis.minute,

    recoveryStatus: {
        available: "Available",
        needsTime: "Needs a new time",
        ended: "Ended"
    },

    parse(value, options, now = Date.now()) {
        options = ObjectUtil.guaranteeObject(options);
        value = String(value ?? "").trim();

        const cutoff = value.match(ReminderSchedule._cutoffRegex);

        if (cutoff !== null) {
            if (typeof options.until !== "undefined" || typeof options.for !== "undefined") {
                return null;
            }

            const [, date, kind, end] = cutoff;

            value = date ?? "";
            options = { ...options, [kind.toLowerCase()]: end };
        }

        const { every, clearEvery, clearEnd, until, for: duration } = options;

        const intent = { now };

        if (typeof every !== "undefined") {
            intent.interval = IntervalUtil.parse(every, true);

            if (intent.interval === null) {
                return null;
            }
        }

        if (!Util.empty(value) && !ReminderSchedule._readStart(value, intent)) {
            return null;
        }

        const hasUntil = typeof until !== "undefined",
            hasDuration = typeof duration !== "undefined",
            hasEnd = hasUntil || hasDuration;

        if (
            (hasUntil && hasDuration) ||
            (hasEnd && (clearEvery || clearEnd)) ||
            (clearEvery && typeof intent.interval !== "undefined")
        ) {
            return null;
        }

        if (clearEvery) {
            intent.interval = null;
        } else if (clearEnd) {
            intent.end = null;
        } else if (hasDuration) {
            intent.duration = IntervalUtil.parse(duration, true);

            if (intent.duration === null) {
                return null;
            }
        } else if (hasUntil) {
            intent.end = ReminderSchedule._parseUntil(until, now);

            if (intent.end === null) {
                return null;
            }
        }

        return intent;
    },

    resolve(intent, current = null) {
        const interval = Object.hasOwn(intent, "interval") ? intent.interval : (current?.interval ?? null);

        ReminderSchedule._validateInterval(interval);

        const { start, nextAt } = ReminderSchedule._resolveStart(intent, current, interval);

        let end = current?.end ?? null;

        if (intent.interval === null) {
            end = null;
        } else if (typeof intent.end !== "undefined") {
            end = intent.end;
        } else if (typeof intent.duration !== "undefined") {
            end = IntervalUtil.getOccurrence(nextAt, intent.duration, 1);
        }

        const schedule = { start, nextAt, interval, end };

        if (current !== null && start === current.start && interval === current.interval && end === current.end) {
            schedule.nextAt = current.nextAt;
        }

        ReminderSchedule._validateTimes(schedule);

        return schedule;
    },

    validate(schedule) {
        ReminderSchedule._validateInterval(schedule.interval);
        ReminderSchedule._validateTimes(schedule);
    },

    _validateInterval(interval) {
        if (interval !== null && !IntervalUtil.isValid(interval)) {
            throw new ReminderError("Invalid reminder interval", interval);
        }
    },

    _validateTimes(schedule) {
        const { start, nextAt, interval, end } = schedule;

        if (!ReminderSchedule._validTime(start) || !ReminderSchedule._validTime(nextAt) || nextAt < start) {
            throw new ReminderError("Invalid start time", start);
        } else if (end !== null && (interval === null || !ReminderSchedule._validTime(end) || end < nextAt)) {
            throw new ReminderError("Invalid reminder end time", end);
        }

        if (interval === null) {
            if (nextAt !== start) {
                throw new ReminderError("Invalid start time", nextAt);
            }

            return;
        }

        const idx = IntervalUtil.getIndex(start, interval, nextAt),
            at = IntervalUtil.getOccurrence(start, interval, idx),
            next = IntervalUtil.getOccurrence(start, interval, idx + 1);

        if (at !== nextAt || next <= at || !ReminderSchedule._validTime(next)) {
            throw new ReminderError("Invalid reminder interval", interval);
        }
    },

    recovery(reminder, now) {
        if (!reminder.isRecurring) {
            return reminder.nextAt < now
                ? { status: ReminderSchedule.recoveryStatus.needsTime, nextAt: null }
                : { status: ReminderSchedule.recoveryStatus.available, nextAt: reminder.nextAt };
        }

        const { start, interval, end } = reminder,
            earliest = Math.max(now, reminder.nextAt),
            nextAt = ReminderSchedule._firstAt(start, interval, earliest);

        if (!ReminderSchedule._validTime(nextAt) || (end !== null && nextAt > end)) {
            return { status: ReminderSchedule.recoveryStatus.ended, nextAt: null };
        }

        return { status: ReminderSchedule.recoveryStatus.available, nextAt };
    },

    restore(reminder, now, at) {
        const nextAt = ReminderSchedule.recovery(reminder, now).nextAt;

        if (at !== null) {
            if (reminder.isRecurring || nextAt !== null || at <= now || !ReminderSchedule._validTime(at)) {
                throw new ReminderError("Invalid replacement time");
            }

            return reminder.clone({ id: 0, start: at, nextAt: at });
        } else if (nextAt === null) {
            const msg = reminder.isRecurring ? "Recurrence ended" : "Replacement time required";
            throw new ReminderError(msg);
        }

        return reminder.clone({ id: 0, nextAt });
    },

    _trailingEveryRegex: /^(.*?)\s+(?:repeat(?:ing)?\s+|recurr(?:ing)?\s+)?every\s+(.+)$/i,
    _cutoffRegex: /^(?:(.*?)\s+)?(for|until)\s+(.+)$/i,
    _everyPrefixRegex: /^every\s+/i,
    _startSeparatorRegex: /^(at|from|starting|start|begins?|on)\s+/i,

    _parseUntil(value, now) {
        value = value.trim();

        if (/^\d{4}$/.test(value)) {
            return new Date(Number(value), 11, 31, 23, 59, 59, 999).getTime();
        }

        return DateUtil.parse(value, { now, complete: true });
    },

    _readStart(value, intent) {
        const trailing = value.match(ReminderSchedule._trailingEveryRegex);

        let interval;

        if (trailing !== null) {
            value = trailing[1];
            interval = IntervalUtil.parse(trailing[2], true);
        } else {
            const every = ReminderSchedule._everyPrefixRegex.test(value),
                prefix = IntervalUtil.readPrefix(value.replace(ReminderSchedule._everyPrefixRegex, ""));

            if (every && prefix === null) {
                return false;
            } else if (every || prefix?.named) {
                interval = prefix.interval;
                value = prefix.rest.replace(ReminderSchedule._startSeparatorRegex, "");
            }
        }

        if (typeof interval !== "undefined") {
            if (interval === null || (typeof intent.interval !== "undefined" && interval !== intent.interval)) {
                return false;
            }

            intent.interval = interval;
        }

        if (Util.empty(value)) {
            return true;
        }

        intent.start = DateUtil.parse(value, { now: intent.now, complete: true });
        return intent.start !== null;
    },

    _validTime(at) {
        return Number.isSafeInteger(at) && Number.isFinite(new Date(at).getTime());
    },

    _firstAt(start, interval, earliest) {
        if (start >= earliest) {
            return start;
        }

        const idx = IntervalUtil.getIndex(start, interval, earliest),
            at = IntervalUtil.getOccurrence(start, interval, idx);

        return at === earliest ? at : IntervalUtil.getOccurrence(start, interval, idx + 1);
    },

    _resolveStart(intent, current, interval) {
        const { start, now } = intent;

        if (current !== null && (typeof start === "undefined" || start === current.start)) {
            if (interval !== current.interval) {
                const pending = current.getPendingTime(now);
                return { start: pending, nextAt: pending };
            }

            const changingEnd = typeof intent.end !== "undefined" || typeof intent.duration !== "undefined",
                nextAt = changingEnd ? current.getPendingTime(now) : current.nextAt;

            return { start: current.start, nextAt };
        }

        if (typeof start === "undefined") {
            if (interval === null) {
                throw new ReminderError("Invalid start time");
            }

            return { start: now, nextAt: IntervalUtil.getOccurrence(now, interval, 1) };
        } else if (interval === null && start < now) {
            throw new ReminderError("Invalid start time", start);
        }

        const nextAt = interval === null ? start : ReminderSchedule._firstAt(start, interval, now);
        return { start, nextAt };
    }
});

export default ReminderSchedule;
