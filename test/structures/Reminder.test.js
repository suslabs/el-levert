import { describe, expect, test } from "vitest";

import Reminder from "../../src/structures/Reminder.js";

import Util from "../../src/util/Util.js";
import IntervalUtil from "../../src/util/date/IntervalUtil.js";

describe("Reminder", () => {
    test("distinguishes the next outstanding slot, latest due slot and terminal slot", () => {
        const once = new Reminder({ start: 1000, nextAt: 1000 });
        expect(once.getDueIndex(999)).toBeNull();
        expect(once.getDueIndex(1000)).toBe(0);
        expect(once.getPendingTime(2000)).toBe(1000);
        expect(once.getOccurrence(1)).toBeNull();

        const recurring = new Reminder({ start: 1000, nextAt: 2000, interval: 1000, end: 3500 });
        expect(recurring.getDueIndex(1999)).toBeNull();
        expect(recurring.getPendingTime(1999)).toBe(2000);
        expect(recurring.getDueIndex(2000)).toBe(1);
        expect(recurring.getPendingTime(2000)).toBe(2000);
        expect(recurring.getDueIndex(4000)).toBe(2);
        expect(recurring.getPendingTime(4000)).toBe(3000);
        expect(recurring.getOccurrence(3)).toBeNull();
        expect(recurring.start).toBe(1000);
    });

    test("serializes nullable metadata, clones the schedule and escapes literal messages", () => {
        const msg = "hello *world*\n> [label](https://example.com)";
        const reminder = new Reminder({ user: "42", start: 1000, nextAt: 1000, msg });

        expect(Reminder.from(reminder)).toBe(reminder);
        expect(Reminder.from(null, true)).toBeNull();
        expect(reminder.hasMessage).toBe(true);
        expect(reminder.getData("rem_")).toEqual({
            rem_id: 0,
            rem_user: "42",
            rem_createdAt: null,
            rem_start: 1000,
            rem_nextAt: 1000,
            rem_interval: null,
            rem_end: null,
            rem_msg: msg
        });
        expect(reminder.isRecurring).toBe(false);
        expect(reminder.getTimestamp(2000).render(true)).toBe("<t:2:f>");
        expect(reminder.getTimestamp(1000).render(false)).toContain("1970");
        expect(reminder.format(1000).render(true)).toContain(
            "**hello \\*world\\*\n\\> \\[label\\](https://example.com)**"
        );
        expect(reminder.format(1000).render(false)).toContain(msg);
        expect(reminder.format(1000, false).render(true)).not.toContain("hello");

        const day = Util.durationMillis.day;
        const recurring = reminder.clone({ interval: day, end: 1000 + day * 2, nextAt: 1000 + day, createdAt: 200 });
        expect(recurring.getDueIndex(1000 + day * 1.5)).toBe(1);
        expect(recurring.getOccurrence(2)).toBe(recurring.end);
        expect(recurring.getOccurrence(3)).toBeNull();
        expect(recurring.format(recurring.nextAt).render(true)).toMatch(/every day until <t:\d+:f>/);
        expect(recurring.clone().getData()).toEqual(recurring.getData());
    });

    test("calculates calendar occurrences from the original date and respects the cutoff", () => {
        const start = new Date(2024, 0, 31, 3).getTime(),
            feb = new Date(2024, 1, 29, 3).getTime(),
            march = new Date(2024, 2, 31, 3).getTime();

        const reminder = new Reminder({ start, nextAt: feb, end: march, interval: "1M" });
        expect(reminder.getOccurrence(1)).toBe(feb);
        expect(reminder.getOccurrence(2)).toBe(march);
        expect(reminder.getOccurrence(3)).toBeNull();
        expect(reminder.getDueIndex(feb - 1)).toBeNull();
        expect(reminder.getDueIndex(feb)).toBe(1);
        expect(reminder.getPendingTime(march)).toBe(march);

        const day = Util.durationMillis.day;
        const mixed = new Reminder({ start, nextAt: start, interval: "1M1D" });
        expect(mixed.getOccurrence(1)).toBe(feb + day);
        expect(mixed.getDueIndex(march + day * 2)).toBe(2);
        expect(IntervalUtil.format("30D")).toBe("4 weeks, 2 days");
    });

    test("keeps local time across daylight saving changes", () => {
        const zone = process.env.TZ;
        process.env.TZ = "Europe/Bucharest";

        try {
            const start = new Date(2026, 2, 28, 8).getTime(),
                next = new Date(2026, 2, 29, 8).getTime();

            const reminder = new Reminder({ start, nextAt: start, interval: "1D" });
            expect(reminder.getOccurrence(1)).toBe(next);
            expect(reminder.getDueIndex(next)).toBe(1);
            expect(next - start).toBe(Util.durationMillis.day - Util.durationMillis.hour);
        } finally {
            if (typeof zone === "undefined") {
                delete process.env.TZ;
            } else {
                process.env.TZ = zone;
            }
        }
    });
});
