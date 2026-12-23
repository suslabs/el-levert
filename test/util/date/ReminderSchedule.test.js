import { describe, expect, test } from "vitest";

import Util from "../../../src/util/Util.js";
import DateUtil from "../../../src/util/date/DateUtil.js";
import IntervalUtil from "../../../src/util/date/IntervalUtil.js";
import ReminderSchedule from "../../../src/util/date/ReminderSchedule.js";

const now = new Date(2026, 0, 31, 15, 23).getTime(),
    today = new Date(2026, 0, 31, 16).getTime();

function resolve(text, options, time = now) {
    const intent = ReminderSchedule.parse(text, options, time);
    expect(intent).not.toBeNull();
    return ReminderSchedule.resolve(intent);
}

describe("ReminderSchedule", () => {
    test("parses complete relative, clock, calendar and ISO fragments at one reference", () => {
        for (const [text, delta] of [
            ["10m", 10 * Util.durationMillis.minute],
            ["2h", 2 * Util.durationMillis.hour],
            ["3d", 3 * Util.durationMillis.day],
            ["in 1 hour", Util.durationMillis.hour]
        ]) {
            expect(resolve(text).nextAt).toBe(now + delta);
            expect(ReminderSchedule.parse(`${text} surplus`, {}, now)).toBeNull();
        }

        expect(resolve("tomorrow at 18:00").nextAt).toBe(new Date(2026, 1, 1, 18).getTime());
        expect(resolve(new Date(today).toISOString()).nextAt).toBe(today);
        expect(resolve("12:46", { every: "10d" }).interval).toBe("10D");
        expect(resolve("every 10d 12:46")).toEqual(resolve("12:46 every 10d"));
        expect(resolve("every day 12:46")).toEqual(resolve("daily at 12:46"));
        expect(resolve("every 1 month at 3 am", {}, new Date(2026, 0, 31, 1).getTime()).nextAt).toBe(
            new Date(2026, 0, 31, 3).getTime()
        );
    });

    test("starts bare series after a full interval and keeps the original calendar anchor", () => {
        const hourly = resolve("hourly");
        expect(hourly).toEqual(resolve("every 1h"));
        expect(hourly.nextAt).toBe(now + Util.durationMillis.hour);
        expect(resolve("in 2 hours", { every: "1h" }).nextAt).toBe(now + 2 * Util.durationMillis.hour);

        const monthly = resolve("monthly");
        expect(monthly.start).toBe(now);
        expect(monthly.nextAt).toBe(new Date(2026, 1, 28, 15, 23).getTime());
        expect(IntervalUtil.getOccurrence(monthly.start, monthly.interval, 2)).toBe(
            new Date(2026, 2, 31, 15, 23).getTime()
        );

        const bounded = resolve("every 1 month for 1 month");
        expect(bounded.end).toBe(new Date(2026, 2, 28, 15, 23).getTime());
        expect(resolve("every day until 2027").end).toBe(new Date(2027, 11, 31, 23, 59, 59, 999).getTime());
    });

    test("includes the exact boundary and skips earlier slots", () => {
        for (const text of ["at 4pm every day", "every day at 4pm", "daily at 4pm", "4pm"]) {
            const options = text === "4pm" ? { every: "1d" } : {};

            expect(resolve(text, options).nextAt).toBe(today);
            expect(resolve(text, options, today).nextAt).toBe(today);
            expect(resolve(text, options, today + 1).nextAt).toBe(today + Util.durationMillis.day);
        }

        const past = today - Util.durationMillis.day;
        expect(ReminderSchedule.resolve({ start: past, interval: "1D", now: today }).nextAt).toBe(today);
        expect(() => resolve("yesterday")).toThrow("Invalid start time");
    });

    test("rejects incomplete or unrepresentable schedules without changing permissive date callers", () => {
        expect(DateUtil.parse("tomorrow garbage")).not.toBeNull();
        expect(() => DateUtil.parseRange("today garbage", "tomorrow", { complete: true })).toThrow("Invalid date");

        for (const input of [
            "not a date",
            "every",
            "every 0d",
            "hourly until tomorrow extra",
            "tomorrow 1h garbage",
            "today to tomorrow",
            "12:46 every 1d junk",
            "every day for 1d until 2027",
            "every 1d at 12:46 --bad"
        ]) {
            expect(ReminderSchedule.parse(input, {}, now)).toBeNull();
        }

        expect(ReminderSchedule.parse(undefined, {}, now)).toEqual({ now });
        expect(ReminderSchedule.parse(null, {}, now)).toEqual({ now });

        expect(ReminderSchedule.recovery({ isRecurring: false, nextAt: now - 1 }, now).status).toBe(
            ReminderSchedule.recoveryStatus.needsTime
        );
        expect(ReminderSchedule.recovery({ isRecurring: false, nextAt: now }, now).status).toBe(
            ReminderSchedule.recoveryStatus.available
        );

        expect(() => resolve("hourly until 2020")).toThrow("end time");
        expect(() => resolve("tomorrow for 1d")).toThrow("end time");
        expect(() => resolve("every 9999999999 years")).toThrow();
        expect(() => ReminderSchedule.resolve({ now, start: now, interval: Number.MAX_SAFE_INTEGER })).toThrow(
            "interval"
        );
    });
});
