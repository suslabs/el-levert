import { Buffer } from "node:buffer";

import LengthTypes from "./LengthTypes.js";
import CountTypes from "./CountTypes.js";

import BoolStrings from "./BoolStrings.js";

import TypeTester from "./TypeTester.js";
import ObjectUtil from "./ObjectUtil.js";
import UnicodeUtil from "./misc/UnicodeUtil.js";

import UtilError from "../errors/UtilError.js";

let Util = {
    durationSeconds: {
        micro: 1 / 1_000_000,
        milli: 1 / 1000,
        second: 1,
        minute: 60,
        hour: 3600,
        day: 86400,
        week: 604800,
        month: 2592000,
        year: 31536000
    },

    dataBytes: {
        byte: 1,
        kilobyte: 1024,
        megabyte: 1048576,
        gigabyte: 1073741824,
        terabyte: 1099511627776
    },

    numbers: "0123456789",
    alphabet: "abcdefghijklmnopqrstuvwxyz",

    random: (a, b) => {
        return a + ~~(Math.random() * (b - a));
    },

    parseInt: (str, radix = 10, defaultValue) => {
        if (typeof str !== "string" || typeof radix !== "number" || radix < 2 || radix > 36) {
            return defaultValue ?? NaN;
        }

        str = str.trim();
        const exp = Util._validNumberRegexes.get(radix);

        if (!exp.test(str)) {
            return defaultValue ?? NaN;
        }

        str = str.replaceAll(",", "");
        return Number.parseInt(str, radix);
    },

    parseBool: (str, defaultValue) => {
        if (typeof str !== "string") {
            return defaultValue ?? null;
        }

        str = str.trim().toLowerCase();

        if (BoolStrings.truthy.has(str)) {
            return true;
        } else if (BoolStrings.falsy.has(str)) {
            return false;
        } else {
            return defaultValue ?? null;
        }
    },

    formatNumber: (num, digits) => {
        const options = {
            maximumFractionDigits: digits
        };

        if ((num !== 0 && Math.abs(num) < 1e-6) || Math.abs(num) >= 1e21) {
            const str = num.toLocaleString("en-US", {
                notation: "scientific",
                useGrouping: false,
                ...options
            });

            return str.toLowerCase();
        }

        return num.toLocaleString("en-US", options);
    },

    splitAt: (str, sep = " ") => {
        const idx = str.indexOf(sep);

        const first = idx === -1 ? str : str.slice(0, idx),
            second = idx === -1 ? "" : str.slice(idx);

        return [first, second];
    },

    delay: ms => {
        ms = Math.round(ms);
        return new Promise(resolve => setTimeout(resolve, ms));
    },

    _normalizeTimeoutError: (timeoutError, defaultMsg) => {
        if (typeof timeoutError === "string") {
            return new UtilError(timeoutError);
        } else if (timeoutError instanceof Error) {
            return timeoutError;
        }

        return new UtilError(defaultMsg);
    },

    _getAbortError: signal => signal.reason ?? new UtilError("Operation aborted"),

    runWithTimeout: (callback, timeoutError, timeout = 10 * Util.durationMillis.second, options) => {
        if (typeof callback !== "function") {
            throw new UtilError("Callback function required");
        }

        timeoutError = Util._normalizeTimeoutError(timeoutError, "Operation timed out");

        timeout = Util.clamp(timeout, 0);
        options = ObjectUtil.guaranteeObject(options);

        let _timeout = null,
            cleared = false;

        const clearTimer = () => {
            cleared = true;
            clearTimeout(_timeout);
            _timeout = null;
        };

        if (timeout > 0 && typeof options.timeoutControls === "function") {
            options.timeoutControls({ clearTimer });
        }

        const res = callback();

        if (timeout <= 0 || cleared || !TypeTester.isPromise(res)) {
            return Promise.resolve(res);
        }

        const timeoutPromise = new Promise((_, reject) => {
            _timeout = setTimeout(() => reject(timeoutError), timeout);
        });

        return Promise.race([res.finally(clearTimer), timeoutPromise]);
    },

    raceSignal: async (promise, signal) => {
        if (signal == null) {
            return await promise;
        }

        let onAbort;

        const abortPromise = new Promise((_, reject) => {
            onAbort = () => reject(Util._getAbortError(signal));

            if (signal.aborted) {
                onAbort();
            } else {
                signal.addEventListener("abort", onAbort, { once: true });
            }
        });

        try {
            return await Promise.race([abortPromise, promise]);
        } finally {
            signal.removeEventListener("abort", onAbort);
        }
    },

    waitForCondition: (cb, timeoutError, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const timeout = options.timeout ?? 0,
            interval = options.interval ?? 100,
            signal = options.signal ?? null;

        if (signal?.aborted) {
            return Promise.reject(Util._getAbortError(signal));
        }

        if (timeout > 0) {
            timeoutError = Util._normalizeTimeoutError(timeoutError, "Condition timed out");
        }

        let _timeout = null,
            _interval = null;

        let onAbort = null;

        const cleanup = () => {
            clearTimeout(_timeout);
            clearInterval(_interval);
            _timeout = _interval = null;

            if (onAbort !== null) {
                signal.removeEventListener("abort", onAbort);
                onAbort = null;
            }
        };

        return new Promise((resolve, reject) => {
            if (signal !== null) {
                onAbort = () => {
                    cleanup();
                    reject(Util._getAbortError(signal));
                };
                signal.addEventListener("abort", onAbort, { once: true });
            }

            if (timeout > 0) {
                _timeout = setTimeout(() => {
                    cleanup();
                    reject(timeoutError);
                }, timeout);
            }

            _interval = setInterval(() => {
                let val = false;

                try {
                    val = Boolean(cb());
                } catch (err) {
                    cleanup();
                    reject(err);

                    return;
                }

                if (val) {
                    cleanup();
                    resolve();
                }
            }, interval);
        });
    },

    maybeAsyncThen: (cb, onFulfilled, onRejected) => {
        let res;

        try {
            res = cb();
        } catch (err) {
            if (typeof onRejected === "function") {
                return onRejected(err);
            }

            throw err;
        }

        if (TypeTester.isPromise(res)) {
            return Promise.resolve(res).then(onFulfilled, onRejected);
        }

        return typeof onFulfilled === "function" ? onFulfilled(res) : res;
    },

    maybeAsyncFinally: (cb, onFinally) => {
        let res;

        try {
            res = cb();
        } catch (err) {
            if (typeof onFinally !== "function") {
                throw err;
            }

            return Util.maybeAsyncThen(onFinally, () => {
                throw err;
            });
        }

        if (TypeTester.isPromise(res)) {
            return Promise.resolve(res).finally(onFinally);
        }

        return typeof onFinally === "function" ? Util.maybeAsyncThen(onFinally, () => res) : res;
    },

    stripSpaces: str => {
        return str.replace(/\s+/g, "");
    },

    splitChars: str => {
        return [...str];
    },

    _leadingSpacesRegex: /^\s*/,
    _trailingSpacesRegex: /\s*$/,
    _transformFirstChar: (str, transform) => {
        str = String(str);

        const leading = str.match(Util._leadingSpacesRegex)[0],
            trailing = str.match(Util._trailingSpacesRegex)[0];

        const content = str.slice(leading.length, str.length - trailing.length);
        return Util.empty(content) ? str : leading + transform(content[0]) + content.slice(1) + trailing;
    },

    capitalize: str => Util._transformFirstChar(str, char => char.toUpperCase()),

    uncapitalize: str => Util._transformFirstChar(str, char => char.toLowerCase()),

    toggleCase: str => {
        str = String(str);
        return [...str].map(char => (char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase())).join("");
    },

    hasDuplicates: (str, sep = "") => {
        if (Util.empty(str)) {
            return false;
        }

        const split = sep === "" ? str : str.split(sep);
        return new Set(split).size !== split.length;
    },

    unique: (str, sep = "") => {
        if (Util.empty(str)) {
            return str;
        }

        const split = sep === "" ? str : str.split(sep);
        return [...new Set(split)].join(sep);
    },

    removeStringRange: (str, i, length = 1, end = false) => {
        const last = end ? length : i + length;
        return str.slice(0, i) + str.slice(last);
    },

    replaceStringRange: (str, replacement, i, length = 1, end = false) => {
        const last = end ? length : i + length;
        return str.slice(0, i) + replacement + str.slice(last);
    },

    maskRanges: (str, ranges, mask = " ") => {
        if (!Util.nonemptyString(str) || Util.empty(ranges) || !Util.nonemptyString(mask)) {
            return str;
        }

        const normalized = ranges
            .filter(range => range.length >= 2)
            .map(([start, end]) => {
                start = Util.clamp(Math.trunc(start), 0, str.length);
                end = Util.clamp(Math.trunc(end), 0, str.length);
                return start <= end ? [start, end] : [end, start];
            })
            .filter(([start, end]) => end > start)
            .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

        if (normalized.length < 1) {
            return str;
        }

        let out = [],
            [maskStart, maskEnd] = normalized[0],
            lastIndex = 0;

        const pushMask = () => {
            out.push(str.slice(lastIndex, maskStart));
            out.push(mask.repeat(maskEnd - maskStart));
            lastIndex = maskEnd;
        };

        for (let i = 1; i < normalized.length; i++) {
            const [start, end] = normalized[i];

            if (start <= maskEnd) {
                maskEnd = Math.max(maskEnd, end);
                continue;
            }

            pushMask();
            maskStart = start;
            maskEnd = end;
        }

        pushMask();
        out.push(str.slice(lastIndex));

        return out.join("");
    },

    randomString: n => {
        return Util.randomElement(Util.alphanumeric, 0, Util.alphanumeric.length, n).join("");
    },

    countChars: str => {
        return str?.length ?? 0;
    },

    countLines: str => {
        if (typeof str !== "string" || str.length === 0) {
            return 0;
        }

        let count = 1,
            pos = 0;

        while ((pos = str.indexOf("\n", pos)) !== -1) {
            count++;
            pos++;
        }

        return count;
    },

    _countFunc: countType => {
        switch (countType) {
            case CountTypes.chars:
                return Util.countChars;
            case CountTypes.lines:
                return Util.countLines;
            default:
                throw new UtilError("Invalid count type: " + countType, countType);
        }
    },
    getCount: (str, countType) => {
        return Util._countFunc(countType)(str);
    },

    overSizeLimits: (str, charLimit, lineLimit) => {
        if (typeof str !== "string") {
            return false;
        }

        let overChars = null,
            overLines = null;

        if (typeof charLimit === "number") {
            const count = Util.countChars(str);

            if (count > charLimit) {
                overChars = count;
            }
        }

        if (typeof lineLimit === "number") {
            const count = Util.countLines(str);

            if (count > lineLimit) {
                overLines = count;
            }
        }

        if (overChars !== null || overLines !== null) {
            return [overChars, overLines];
        } else {
            return false;
        }
    },

    _getTrimSuffix: (total, kept, unit) => {
        const diff = total - kept;
        return ` ... (${diff} more ${unit}${Util.s(diff)})`;
    },

    _trimChars: (str, charLimit, totalChars, options) => {
        const { tight, showDiff, ellipsis } = options;

        if (!showDiff) {
            const newLimit = tight ? Util.clamp(charLimit - ellipsis.length, 0) : charLimit,
                trimmed = UnicodeUtil.sliceSafe(str, 0, newLimit);

            return trimmed + ellipsis;
        }

        if (!tight) {
            const trimmed = UnicodeUtil.sliceSafe(str, 0, charLimit);
            return (trimmed + Util._getTrimSuffix(totalChars, trimmed.length, "character")).trim();
        }

        let newLimit = charLimit;

        while (newLimit > 0) {
            const trimmed = UnicodeUtil.sliceSafe(str, 0, newLimit),
                suffix = Util._getTrimSuffix(totalChars, trimmed.length, "character");

            if (trimmed.length + suffix.length <= charLimit) {
                return (trimmed + suffix).trim();
            }

            newLimit = Math.min(newLimit - 1, charLimit - suffix.length);
        }

        const trimmed = UnicodeUtil.sliceSafe(str, 0, Util.clamp(charLimit - ellipsis.length, 0));
        return trimmed + ellipsis;
    },

    _trimLines: (str, charLimit, lineLimit, oversized, options) => {
        const [chars, lines] = oversized;

        const { tight, showDiff, ellipsis } = options,
            hasCharLimit = typeof charLimit === "number";

        let trimmed = str.split("\n").slice(0, lineLimit).join("\n");

        if (hasCharLimit && trimmed.length > charLimit) {
            return Util._trimChars(trimmed, charLimit, chars ?? str.length, options);
        }

        let suffix = showDiff ? Util._getTrimSuffix(lines, lineLimit, "line") : ellipsis;

        if (tight && hasCharLimit && trimmed.length + suffix.length > charLimit) {
            if (suffix.length > charLimit) {
                suffix = ellipsis;
            }

            const newLimit = Util.clamp(charLimit - suffix.length, 0);
            trimmed = UnicodeUtil.sliceSafe(trimmed, 0, newLimit);
        }

        return showDiff ? (trimmed + suffix).trim() : trimmed + suffix;
    },

    trimString: (str, charLimit, lineLimit, options) => {
        if (typeof str !== "string") {
            return str;
        }

        options = ObjectUtil.guaranteeObject(options);

        const tight = options.tight ?? false,
            showDiff = options.showDiff ?? false;

        const oversized = options.oversized ?? Util.overSizeLimits(str, charLimit, lineLimit);

        if (!oversized) {
            return str;
        }

        const hasCharLimit = typeof charLimit === "number",
            hasLineLimit = typeof lineLimit === "number";

        if (tight && hasCharLimit && charLimit <= 0) {
            return "";
        } else if (tight && hasLineLimit && lineLimit <= 0) {
            return "";
        }

        const [chars, lines] = oversized,
            ellipsis = tight && hasCharLimit && charLimit < 3 ? ".".repeat(charLimit) : "...";

        const trimOptions = { tight, showDiff, ellipsis };

        if (lines !== null) {
            return Util._trimLines(str, charLimit, lineLimit, oversized, trimOptions);
        } else if (chars !== null) {
            return Util._trimChars(str, charLimit, chars, trimOptions);
        }

        return str;
    },

    trimWithSuffix: (body, suffix, charLimit, lineLimit, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const separator = options.separator ?? "\n\n",
            fallback = options.fallback ?? "";

        const trimOptions = {
            ...options,
            oversized: undefined
        };

        const hasBody = typeof body === "string" && body.length > 0,
            hasSuffix = typeof suffix === "string" && suffix.length > 0;

        if (!hasBody && !hasSuffix) {
            return fallback;
        } else if (!hasBody) {
            return Util.trimString(suffix, charLimit, lineLimit, trimOptions);
        } else if (!hasSuffix) {
            return Util.trimString(body, charLimit, lineLimit, trimOptions);
        }

        const combined = `${body}${separator}${suffix}`;

        if (!Util.overSizeLimits(combined, charLimit, lineLimit)) {
            return combined;
        }

        const hasCharLimit = typeof charLimit === "number",
            hasLineLimit = typeof lineLimit === "number";

        const bodyCharLimit = hasCharLimit ? charLimit - separator.length - suffix.length : null,
            bodyLineLimit = hasLineLimit ? lineLimit - (Util.countLines(separator + suffix) - 1) : null;

        if ((hasCharLimit && bodyCharLimit < 4) || (hasLineLimit && bodyLineLimit < 1)) {
            return Util.trimString(suffix, charLimit, lineLimit, trimOptions);
        }

        const trimmedBody = Util.trimString(body, bodyCharLimit, bodyLineLimit, {
            ...trimOptions,
            tight: true
        });

        if (trimmedBody === "...") {
            return Util.trimString(suffix, charLimit, lineLimit, trimOptions);
        }

        return `${trimmedBody}${separator}${suffix}`;
    },

    findNthCharacter: (str, char, n) => {
        let idx = -1;

        for (; n > 0; n--) {
            idx = str.indexOf(char, idx + 1);

            if (idx === -1) {
                return -1;
            }
        }

        return idx;
    },

    hasPrefix: (prefixes, str) => {
        if (typeof str !== "string") {
            return false;
        }

        prefixes = Array.isArray(prefixes) ? prefixes : [prefixes];
        return prefixes.some(prefix => str.startsWith(prefix));
    },

    length: val => {
        const count = val?.length ?? val?.size;

        if (typeof count === "number") {
            return count;
        }

        return TypeTester.isPlainObject(val) ? Object.keys(val).length : 0;
    },

    stringLength: val => {
        return val == null ? 0 : String(val).length;
    },

    _lengthFunc: lengthType => {
        switch (lengthType) {
            case LengthTypes.array:
                return Util.length;
            case LengthTypes.string:
                return Util.stringLength;
            default:
                throw new UtilError("Invalid length type: " + lengthType, lengthType);
        }
    },
    getLength: (val, lengthType) => {
        return Util._lengthFunc(lengthType)(val);
    },

    nonemptyString: str => {
        return typeof str === "string" && str.length > 0;
    },

    empty: val => {
        return Util.length(val) === 0;
    },

    single: val => {
        return Util.length(val) === 1;
    },

    multiple: val => {
        return Util.length(val) > 1;
    },

    s: (val, plural = "s", singular = "") => {
        if (typeof val === "number") {
            return val === 1 ? singular : plural;
        } else {
            return Util.single(val) ? singular : plural;
        }
    },

    first: (val, start = 0, n = 1) => {
        if (val == null) {
            return n > 1 ? [] : undefined;
        }

        return n > 1 ? val.slice(start, start + n) : val[start];
    },

    last: (val, end = 0, n = 1) => {
        return n > 1 ? val.slice(-end - n, -end || undefined) : val.at(-end - 1);
    },

    after: (val, start = 0, n = -1) => {
        return n > 0 ? val.slice(start + 1, start + 1 + n) : val.slice(start + 1);
    },

    before: (val, end = 0, n = -1) => {
        return n > 0 ? val.slice(Math.max(0, end - n), end) : val.slice(0, end);
    },

    randomElement: (val, a = 0, b = val.length, n = 1) => {
        return n > 1 ? Array.from({ length: n }, () => val[Util.random(a, b)]) : val[Util.random(a, b)];
    },

    setFirst(array, value, start = 0) {
        array[start] = value;
        return array;
    },

    setLast(array, value, end = 0) {
        array[array.length - end - 1] = value;
        return array;
    },

    setAfter(array, value, start = 0) {
        array.splice(start + 1, value.length, ...value);
        return array;
    },

    setRandomElement(array, value, a = 0, b = array.length) {
        array[a + ~~(Math.random() * (b - a))] = value;
        return array;
    },

    clamp: (x, a, b) => {
        a ??= -Infinity;
        b ??= Infinity;

        return Math.max(Math.min(x, b), a);
    },

    round: (num, digits) => {
        const exp = 10 ** digits;
        return Math.round((num + Number.EPSILON) * exp) / exp;
    },

    smallRound: (num, digits) => {
        if (num === 0) {
            return 0;
        }

        const tresh = 1 / 10 ** digits;

        if (Math.abs(num) <= tresh) {
            digits = -Math.floor(Math.log10(Math.abs(num)));
        }

        return Util.round(num, digits);
    },

    normalizeLimit: (val, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const allowZero = options.allowZero ?? false,
            round = options.round ?? true,
            fallback = options.fallback ?? -1;

        const min = options.min ?? null,
            max = options.max ?? null;

        if (!Number.isFinite(val) || (allowZero ? val < 0 : val <= 0)) {
            return fallback;
        }

        if (round) {
            val = Math.round(val);
        }

        if (!allowZero && val <= 0) {
            return fallback;
        }

        if (min !== null || max !== null) {
            val = Util.clamp(val, min, max);
        }

        return val === 0 ? 0 : val;
    },

    approxEquals: (a, b, epsilon = Number.EPSILON) => {
        return Math.abs(a - b) <= epsilon;
    },

    deviate: (x, y) => {
        return x + (Math.random() * (2 * y) - y);
    },

    countDigits: (num, base = 10) => {
        if (num === 0) {
            return 1;
        }

        const log = Math.log(Math.abs(num)) / Math.log(base);
        return Math.floor(log) + 1;
    },

    numberToBytes: num => {
        if (!Number.isSafeInteger(num) || num < 0) {
            return null;
        }

        const bytes = new Uint8Array(num === 0 ? 0 : Math.ceil(Util.countDigits(num, 2) / 8));

        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = num % 0x100;
            num = Math.floor(num / 0x100);
        }

        return bytes;
    },

    bytesToNumber: bytes => {
        let num = 0,
            place = 1;

        for (let i = 0; i < bytes.length; i++) {
            num += bytes[i] * place;
            place *= 0x100;
        }

        return num;
    },

    bytesToHex: bytes => {
        if (bytes == null) {
            return "";
        }

        if (Buffer.isBuffer(bytes)) {
            return bytes.toString("hex");
        } else if (ArrayBuffer.isView(bytes) || bytes instanceof ArrayBuffer) {
            return Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength).toString("hex");
        } else if (Array.isArray(bytes)) {
            let hex = "";

            for (let i = 0; i < bytes.length; i++) {
                hex += bytes[i].toString(16).padStart(2, "0");
            }

            return hex;
        }

        return "";
    },

    hexToBytes: hex => {
        if (hex == null) {
            return Buffer.alloc(0);
        } else if (Buffer.isBuffer(hex)) {
            return hex;
        } else if (ArrayBuffer.isView(hex) || hex instanceof ArrayBuffer) {
            return Buffer.from(hex.buffer ?? hex, hex.byteOffset ?? 0, hex.byteLength);
        } else if (Array.isArray(hex)) {
            return Buffer.from(hex);
        } else if (typeof hex !== "string") {
            return Buffer.alloc(0);
        }

        const cleanHex = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex,
            normalizedHex = cleanHex.length % 2 === 0 ? cleanHex : `0${cleanHex}`;

        return Buffer.from(normalizedHex, "hex");
    },

    urlRegex: /(\S*?):\/\/(?:([^/.]+)\.)?([^/.]+)\.([^/\s]+)\/?(\S*)?/,

    validUrl: url => {
        return Util.validUrlRegex.test(url);
    },

    createDeadline: (timeout, now = Date.now()) => {
        timeout = Util.normalizeLimit(timeout);
        return timeout === -1 ? null : now + timeout;
    },

    getRemainingTime: (deadline, cap = -1, min = null, now = Date.now()) => {
        const left = deadline === null ? -1 : Math.max(0, deadline - now);

        let out;

        if (left === -1) {
            out = cap;
        } else if (cap === -1) {
            out = left;
        } else {
            out = Math.min(left, cap);
        }

        return out === -1 || min === null ? out : Math.max(min, out);
    },

    timeDelta: (d1, d2, div = 1) => {
        let t1 = d1.getTime?.() ?? d1,
            t2 = d2.getTime?.() ?? d2;

        if ([typeof d1, typeof d2].includes("bigint")) {
            t1 = BigInt(t1);
            t2 = BigInt(t2);
            div = BigInt(div);

            const dt = (t2 - t1) / div;
            return dt < 0n ? -dt : dt;
        } else {
            t1 = Number(t1);
            t2 = Number(t2);

            const dt = (t2 - t1) / div;
            return Math.round(Math.abs(dt));
        }
    },

    _resolveUnitDurations: (amount, scaleTable, options, defaultBlacklist = [], defaultFallback = "second") => {
        options = ObjectUtil.guaranteeObject(options);

        const unit = options.unit,
            largestOnly = options.largestOnly ?? false,
            largestN = options.largestN ?? 0;

        const whitelist = Array.isArray(options.whitelist) ? options.whitelist : [],
            blacklist = Array.isArray(options.blacklist) ? options.blacklist : defaultBlacklist;

        const digits = options.digits;

        if (unit != null) {
            const scale = scaleTable[unit];

            if (typeof scale === "undefined") {
                throw new UtilError(`Invalid unit: "${unit}"`);
            }

            return { [unit]: amount / scale };
        }

        const availableUnits = Object.keys(scaleTable)
            .filter(name => {
                const inWhitelist = Util.empty(whitelist) || whitelist.includes(name),
                    inBlacklist = blacklist.includes(name);

                return inWhitelist && !inBlacklist;
            })
            .reverse();

        if (amount < 1 && availableUnits.includes(defaultFallback)) {
            return { [defaultFallback]: amount };
        }

        if (largestOnly) {
            const unit = availableUnits.find(name => amount >= scaleTable[name]) ?? defaultFallback,
                scale = scaleTable[unit];

            const val = typeof digits === "number" ? amount / scale : Math.floor(amount / scale);
            return { [unit]: val };
        }

        const durations = {};

        let hitFirst = false,
            n = 0;

        let rem = amount;

        for (const name of availableUnits) {
            const secs = scaleTable[name];

            if (rem >= secs) {
                hitFirst = true;

                const duration = Math.floor(rem / secs);
                durations[name] = duration;

                rem -= duration * secs;
            }

            if (hitFirst) {
                n++;
            }

            if (largestN > 0 && n >= largestN) {
                break;
            }
        }

        if (!hitFirst && availableUnits.includes(defaultFallback)) {
            durations[defaultFallback] = amount;
        }

        return durations;
    },

    formatUnitDurations: (durations, namesTable, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const format = options.format ?? false,
            short = options.short ?? false,
            spaceOnShort = options.spaceOnShort ?? false,
            digits = options.digits;

        if (!format) {
            return durations;
        }

        const formatted = Object.entries(durations).map(([name, val]) => {
            const numText = Util.formatNumber(val, digits);

            if (short) {
                const shortName = namesTable[name]?.shortName ?? name,
                    sep = spaceOnShort ? " " : "";

                return `${numText}${sep}${shortName}`;
            }

            const nameInfo = namesTable[name];

            let label;

            if (nameInfo == null) {
                label = `${name}${Util.s(val)}`;
            } else {
                label = val === 1 ? nameInfo.fullName : nameInfo.fullNamePlural;
            }

            return `${numText} ${label}`;
        });

        return formatted.join(", ");
    },

    durationNames: {
        micro: {
            fullName: "microsecond",
            fullNamePlural: "microseconds",
            shortName: "us"
        },
        milli: {
            fullName: "millisecond",
            fullNamePlural: "milliseconds",
            shortName: "ms"
        },
        second: {
            fullName: "second",
            fullNamePlural: "seconds",
            shortName: "s"
        },
        minute: {
            fullName: "minute",
            fullNamePlural: "minutes",
            shortName: "m"
        },
        hour: {
            fullName: "hour",
            fullNamePlural: "hours",
            shortName: "h"
        },
        day: {
            fullName: "day",
            fullNamePlural: "days",
            shortName: "d"
        },
        week: {
            fullName: "week",
            fullNamePlural: "weeks",
            shortName: "w"
        },
        month: {
            fullName: "month",
            fullNamePlural: "months",
            shortName: "mo"
        },
        year: {
            fullName: "year",
            fullNamePlural: "years",
            shortName: "y"
        }
    },

    duration: (delta, options) => {
        options = ObjectUtil.guaranteeObject(options);
        options = { ...options };
        delete options.spaceOnShort;

        delta = Number(delta ?? 0);
        const amount = (Number.isFinite(delta) ? Math.max(0, delta) : 0) * Util.durationSeconds.milli;

        const durations = Util._resolveUnitDurations(
            amount,
            Util.durationSeconds,
            options,
            ["micro", "milli"],
            "second"
        );

        return Util.formatUnitDurations(durations, Util.durationNames, options);
    },

    shortDuration: delta => {
        return Util.duration(delta, { format: true, short: true, largestOnly: true });
    },

    _byteNames: {
        byte: {
            fullName: "byte",
            fullNamePlural: "bytes",
            shortName: "B"
        },
        kilobyte: {
            fullName: "kilobyte",
            fullNamePlural: "kilobytes",
            shortName: "KB"
        },
        megabyte: {
            fullName: "megabyte",
            fullNamePlural: "megabytes",
            shortName: "MB"
        },
        gigabyte: {
            fullName: "gigabyte",
            fullNamePlural: "gigabytes",
            shortName: "GB"
        },
        terabyte: {
            fullName: "terabyte",
            fullNamePlural: "terabytes",
            shortName: "TB"
        }
    },

    formatSize: (size, options) => {
        options = ObjectUtil.guaranteeObject(options);
        options = { format: true, largestOnly: true, digits: 2, ...options, spaceOnShort: true };

        size = Number(size ?? 0);

        const amount = Number.isFinite(size) ? Math.max(0, size) : 0,
            durations = Util._resolveUnitDurations(amount, Util.dataBytes, options, [], "byte");
        return Util.formatUnitDurations(durations, Util._byteNames, options);
    },

    getByteLength: (data, encoding = "utf8") => {
        if (data == null) {
            return 0;
        } else if (Buffer.isBuffer(data)) {
            return data.length;
        } else if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) {
            return data.byteLength;
        } else if (typeof data === "string") {
            return Buffer.byteLength(data, encoding);
        } else if (Array.isArray(data)) {
            return data.length;
        } else if (TypeTester.isObject(data) && data.type === "Buffer" && Array.isArray(data.data)) {
            return data.data.length;
        }

        try {
            return Buffer.byteLength(JSON.stringify(data) ?? "", encoding);
        } catch {
            return 0;
        }
    },

    getErrorMessage: (err, fallback = "No error message available") => {
        if (TypeTester.isObject(err)) {
            return err.stack ?? err.message ?? fallback;
        } else {
            return err ?? fallback;
        }
    },

    sameValue: (a, b) => {
        if (a === b) {
            return true;
        } else if (a == null || b == null || typeof a !== typeof b) {
            return false;
        } else if (
            (ArrayBuffer.isView(a) || a instanceof ArrayBuffer) &&
            (ArrayBuffer.isView(b) || b instanceof ArrayBuffer)
        ) {
            if (a.byteLength !== b.byteLength) {
                return false;
            }

            const viewA = a instanceof Uint8Array ? a : new Uint8Array(a.buffer ?? a, a.byteOffset ?? 0, a.byteLength),
                viewB = b instanceof Uint8Array ? b : new Uint8Array(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength);

            return Buffer.compare(viewA, viewB) === 0;
        } else if (TypeTester.isObject(a) && TypeTester.isObject(b)) {
            return JSON.stringify(a) === JSON.stringify(b);
        } else {
            return false;
        }
    },

    takeArgument: (args, name) => {
        if (Util.empty(args)) {
            throw new UtilError(`Missing required argument: ${name}`);
        }

        return args.shift();
    },

    resolveValidation: (value, msg, ref, errorClass = UtilError, throwErrors = true) => {
        const errored = typeof msg !== "undefined";

        if (throwErrors) {
            return errored
                ? (() => {
                      throw new errorClass(msg, ref);
                  })()
                : value;
        } else {
            return errored ? [null, msg] : [value, null];
        }
    }
};

{
    Util.durationMillis = Object.fromEntries(
        Object.entries(Util.durationSeconds).map(([unit, seconds]) => [unit, seconds / Util.durationSeconds.milli])
    );

    Util.alphabetUpper = Util.alphabet.toUpperCase();
    Util.alphanumericUpper = Util.numbers + Util.alphabetUpper;
    Util.alphanumeric = Util.numbers + Util.alphabet + Util.alphabetUpper;

    Util._validNumberRegexes = new Map();

    for (let radix = 2; radix <= 36; radix++) {
        const validChars = Util.alphanumericUpper.slice(0, radix),
            exp = new RegExp(`^[+-]?[${validChars}]+(,[${validChars}]+)*$`, "i");

        Util._validNumberRegexes.set(radix, exp);
    }

    Util.validUrlRegex = new RegExp(`^${Util.urlRegex.source}$`);
}

Util = Object.freeze(Util);
export default Util;
