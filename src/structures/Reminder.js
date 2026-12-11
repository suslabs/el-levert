import { TimestampStyles } from "discord.js";

import BaseStructure from "./BaseStructure.js";

import { fmt, bold, literal, timestamp } from "./text/format.js";

import Util from "../util/Util.js";
import IntervalUtil from "../util/date/IntervalUtil.js";

class Reminder extends BaseStructure {
    static defaultValues = {
        id: 0,
        user: "0",
        start: 0,
        end: null,
        msg: "",
        interval: null
    };

    static dataProps = ["id", "user", "start", "end", "msg", "interval"];
    static nullableDataProps = ["msg", "end", "interval"];

    constructor(data) {
        super(data);
    }

    get hasMessage() {
        return !Util.empty(this.msg);
    }

    get isRecurring() {
        return this.interval !== null;
    }

    sameSchedule(other) {
        return this.start === other.start && this.end === other.end && this.interval === other.interval;
    }

    getOccurrenceIndex(date = Date.now(), next = false) {
        if (date < this.start) {
            return next ? 0 : null;
        } else if (!this.isRecurring) {
            return 0;
        }

        const idx = IntervalUtil.getIndex(this.start, this.interval, date) + Number(next);
        return this.end === null ? idx : Math.min(idx, IntervalUtil.getIndex(this.start, this.interval, this.end));
    }

    getOccurrence(idx, next = false) {
        idx += Number(next);

        if (idx < 0 || (!this.isRecurring && idx !== 0)) {
            return null;
        }

        const occurrence = this.isRecurring ? IntervalUtil.getOccurrence(this.start, this.interval, idx) : this.start;
        return this.end === null || occurrence <= this.end ? occurrence : null;
    }

    getTimestamp(style = TimestampStyles.ShortDateTime) {
        const occurrence = this.getOccurrence(this.getOccurrenceIndex(Date.now(), true));
        return occurrence === null ? literal("not scheduled") : timestamp(occurrence, style);
    }

    format(includeMsg = true) {
        let format = this.getTimestamp();

        if (this.isRecurring) {
            const interval = IntervalUtil.format(this.interval);
            const end = this.end === null ? "" : fmt` until ${timestamp(this.end, TimestampStyles.ShortDateTime)}`;
            format = fmt`${format} (every ${interval}${end})`;
        }

        if (includeMsg && this.hasMessage) {
            format = fmt`${format} with the message:\n${bold(this.msg)}`;
        }

        return format;
    }
}

export default Reminder;
