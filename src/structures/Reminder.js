import { TimestampStyles } from "discord.js";

import BaseStructure from "./BaseStructure.js";

import { fmt, bold, configEmoji, timestamp } from "./text/format.js";

import Util from "../util/Util.js";
import IntervalUtil from "../util/date/IntervalUtil.js";

class Reminder extends BaseStructure {
    static revisionTarget = "reminder";

    static defaultValues = {
        id: 0,
        user: "0",
        createdAt: null,
        start: 0,
        nextAt: 0,
        interval: null,
        end: null,
        msg: null
    };

    static dataProps = ["id", "user", "createdAt", "start", "nextAt", "interval", "end", "msg"];
    static nullableDataProps = ["createdAt", "interval", "end", "msg"];

    get hasMessage() {
        return !Util.empty(this.msg);
    }

    get isRecurring() {
        return this.interval !== null;
    }

    sameSchedule(other) {
        return (
            this.start === other.start &&
            this.interval === other.interval &&
            this.end === other.end &&
            this.nextAt === other.nextAt
        );
    }

    getOccurrence(idx) {
        if (idx === 0) {
            return this.start;
        } else if (idx < 0 || !this.isRecurring) {
            return null;
        }

        const at = IntervalUtil.getOccurrence(this.start, this.interval, idx);
        return this.end === null || at <= this.end ? at : null;
    }

    getDueIndex(now) {
        if (now < this.nextAt) {
            return null;
        } else if (!this.isRecurring) {
            return 0;
        }

        const through = this.end === null ? now : Math.min(now, this.end),
            idx = IntervalUtil.getIndex(this.start, this.interval, through),
            at = this.getOccurrence(idx);

        return at !== null && at >= this.nextAt ? idx : null;
    }

    getPendingTime(now) {
        const idx = this.getDueIndex(now);
        return idx === null ? this.nextAt : this.getOccurrence(idx);
    }

    getTimestamp(at, style = TimestampStyles.ShortDateTime) {
        return timestamp(at, style);
    }

    format(at, includeMsg = true, relative = false) {
        let format = this.getTimestamp(at);

        if (relative) {
            format = fmt`${format} (${this.getTimestamp(at, TimestampStyles.RelativeTime)})`;
        }

        if (this.isRecurring) {
            const interval = IntervalUtil.format(this.interval),
                end = this.end === null ? "" : fmt` until ${this.getTimestamp(this.end)}`;

            format = fmt`${format} (every ${interval}${end})`;
        }

        if (includeMsg && this.hasMessage) {
            format = fmt`${format} with the message:\n${bold(this.msg)}`;
        }

        return format;
    }

    formatSnooze(recurring) {
        const note = recurring ? " Only this occurrence moved." : "",
            message = this.hasMessage ? fmt`\n${bold(this.msg)}` : "";

        return fmt`${configEmoji("info")} Reminder snoozed until ${this.getTimestamp(this.nextAt)}.${note}${message}`;
    }
}

export default Reminder;
