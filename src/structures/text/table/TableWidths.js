import Util from "../../../util/Util.js";

import UtilError from "../../../errors/UtilError.js";

class TableWidths {
    constructor(columns, gutters, frame, cap) {
        this._columns = columns;
        this._gutters = gutters;
        this._frame = frame;
        this._cap = cap;

        this._floors = columns.map(col => col.min);
        this._natural = columns.map(col => col.min);
        this._spans = [];
    }

    demand(first, end, min, natural) {
        if (end === first + 1) {
            const max = this._columns[first].max;

            if (min > max) {
                throw new UtilError("Table value exceeds column width", { column: first });
            }

            this._floors[first] = Math.max(this._floors[first], min);
            this._natural[first] = Math.min(max, Math.max(this._natural[first], natural));
        } else {
            this._spans.push({ first, end, min, natural });
        }
    }

    fit(ancillaryWidth) {
        this._spans.sort((a, b) => a.end - b.end || b.first - a.first);
        this._satisfy(this._floors, "min", true);

        const available = this._cap - this._frame,
            floor = this._sum(this._floors);

        if (floor > available) {
            throw new UtilError("Table maximum width is below the required width");
        }

        for (let i = 0; i < this._natural.length; i++) {
            this._natural[i] = Math.max(this._natural[i], this._floors[i]);
        }

        this._satisfy(this._natural, "natural", false);

        let natural = this._sum(this._natural);

        if (!Number.isFinite(this._cap) && ancillaryWidth > natural + this._frame) {
            const extra = ancillaryWidth - natural - this._frame;

            for (let i = this._natural.length - 1, remaining = extra; i >= 0 && remaining > 0; i--) {
                const add = Math.min(remaining, this._columns[i].max - this._natural[i]);
                this._natural[i] += add;
                remaining -= add;
            }

            natural = this._sum(this._natural);
        }

        if (!Number.isSafeInteger(natural)) {
            throw new UtilError("Invalid total table width");
        }

        if (natural <= available) {
            return this._natural;
        }

        return this._distribute(available - floor, natural - floor);
    }

    _sum(widths) {
        return widths.reduce((total, width) => total + width, 0);
    }

    _satisfy(widths, key, required) {
        if (Util.empty(this._spans)) {
            return;
        }

        // A Fenwick tree keeps range widths current as satisfying one span changes the next.
        const totals = Array(widths.length + 1).fill(0);

        const increase = (col, add) => {
            for (let i = col + 1; i < totals.length; i += i & -i) {
                totals[i] += add;
            }
        };
        const prefix = end => {
            let total = 0;

            for (let i = end; i > 0; i -= i & -i) {
                total += totals[i];
            }
            return total;
        };

        const prev = [];

        for (let i = 0; i < widths.length; i++) {
            prev.push(widths[i] < this._columns[i].max ? i : (prev[i - 1] ?? -1));
            increase(i, widths[i]);
        }

        const find = i => {
            let idx = i;
            while (idx >= 0 && prev[idx] !== idx) {
                idx = prev[idx];
            }
            while (i >= 0 && prev[i] !== idx) {
                const next = prev[i];
                prev[i] = idx;
                i = next;
            }
            return idx;
        };

        for (const constraint of this._spans) {
            const { first, end } = constraint,
                width = prefix(end) - prefix(first) + (end - first - 1) * this._gutters;

            let missing = constraint[key] - width,
                i = find(end - 1);

            while (missing > 0 && i >= first) {
                const max = this._columns[i].max,
                    add = Math.min(max - widths[i], missing);

                widths[i] += add;
                missing -= add;
                increase(i, add);

                if (widths[i] === max) {
                    prev[i] = find(i - 1);
                    i = prev[i];
                }
            }

            if (required && missing > 0) {
                throw new UtilError("Table span exceeds column widths", { column: first });
            }
        }
    }

    _distribute(budget, total) {
        const widths = this._floors.slice();

        const shares = widths.map((floor, i) => {
            const headroom = this._natural[i] - floor,
                share = (headroom / total) * budget,
                whole = Math.floor(share);

            widths[i] += whole;
            return { i, rem: share - whole, whole };
        });

        const remain = budget - shares.reduce((sum, share) => sum + share.whole, 0);
        shares.sort((a, b) => b.rem - a.rem || a.i - b.i);

        for (let i = 0; i < remain; i++) {
            widths[shares[i].i]++;
        }

        return widths;
    }
}

export default TableWidths;
