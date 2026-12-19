import { parse } from "chrono-node";

import Util from "../Util.js";
import ObjectUtil from "../ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

const DateUtil = Object.freeze({
    today: () => new Date().toISOString().slice(0, 10),

    formatDate: date => {
        return new Date(date).toLocaleString("en-GB", {
            weekday: "short",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            timeZoneName: "short",
            timeZone: "UTC"
        });
    },

    parse: (value, options) => {
        if (!Util.nonemptyString(value)) {
            return null;
        }

        value = value.trim();
        options = ObjectUtil.guaranteeObject(options);

        const reference = new Date(options.now ?? Date.now()),
            candidates = [value, `in ${value}`];

        for (const text of candidates) {
            const matches = parse(text, reference),
                [match] = matches;

            if (typeof match === "undefined") {
                continue;
            }

            if (
                options.complete &&
                (!Util.single(matches) || match.index !== 0 || match.text.length !== text.length || match.end)
            ) {
                continue;
            }

            const time = match.start.date().getTime();
            return Number.isFinite(time) ? time : null;
        }

        return null;
    },

    parseRange: (fromText, toText, options) => {
        const from = DateUtil.parse(fromText, options),
            to = DateUtil.parse(toText, options);

        if (Util.nonemptyString(fromText) && from === null) {
            throw new UtilError(`Invalid date: \`${fromText}\`.`);
        } else if (Util.nonemptyString(toText) && to === null) {
            throw new UtilError(`Invalid date: \`${toText}\`.`);
        } else if (from !== null && to !== null && from > to) {
            throw new UtilError("The start date must be before the end date.");
        }

        return { from, to };
    }
});

export default DateUtil;
