import { Buffer } from "node:buffer";

import Util from "./Util.js";
import TypeTester from "./TypeTester.js";

import LengthTypes from "./LengthTypes.js";

const ArrayUtil = Object.freeze({
    withLength: (length, callback) => {
        const getValue = ArrayUtil._fallbackFunc(callback);
        return Array.from({ length }, (_, i) => getValue(i));
    },

    fromAsync: async (iterable, callback) => {
        const getValue = ArrayUtil._valueFunc(callback);

        const values = [];

        for await (const value of iterable) {
            values.push(await getValue(value));
        }

        return values;
    },

    guaranteeArray: (obj, length, nullEmpty = false) => {
        if (nullEmpty && obj == null) {
            return [];
        } else if (typeof length !== "number") {
            return Array.isArray(obj) ? obj : [obj];
        }

        return Array.isArray(obj)
            ? obj.concat(new Array(Util.clamp(length - obj.length, 0)).fill())
            : new Array(length).fill(obj);
    },

    compact: array => ArrayUtil.guaranteeArray(array, null, true).filter(Boolean),
    compactStrings: array => ArrayUtil.guaranteeArray(array, null, true).filter(Util.nonemptyString),

    mapBatch: (array, shouldMap, mapBatch, fallback) => {
        if (Util.empty(array)) {
            return [];
        }

        const getFallback = ArrayUtil._fallbackFunc(fallback);

        const out = Array(array.length),
            targets = [],
            indexes = [];

        for (const [i, item] of array.entries()) {
            if (shouldMap(item, i)) {
                targets.push(item);
                indexes.push(i);
            } else {
                out[i] = getFallback(item, i);
            }
        }

        if (Util.empty(targets)) {
            return out;
        }

        return Util.maybeAsyncThen(
            () => mapBatch(targets),
            mapped => {
                for (const [i, outIdx] of indexes.entries()) {
                    out[outIdx] = mapped[i];
                }

                return out;
            }
        );
    },

    guaranteeSet: obj => {
        if (obj instanceof Set) {
            return obj;
        } else if (obj == null) {
            return new Set();
        }

        return new Set(Array.isArray(obj) ? obj : [obj]);
    },

    guaranteeFirst: obj => {
        return Array.isArray(obj) ? obj[0] : obj;
    },

    sum: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback);
        return array.reduce((total, item) => total + getValue(item), 0);
    },

    concat: (array, ...args) => {
        return Array.isArray(array) ? array.concat(...args) : [array, ...args].join("");
    },

    frequency: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback);

        return array.reduce((map, item) => {
            const val = getValue(item);
            map.set(val, (map.get(val) || 0) + 1);

            return map;
        }, new Map());
    },

    hasDuplicates: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback),
            values = array.map(item => getValue(item));

        return new Set(values).size !== values.length;
    },

    unique: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback),
            seen = new Set();

        return array.filter(item => {
            const val = getValue(item);

            if (seen.has(val)) {
                return false;
            } else {
                seen.add(val);
                return true;
            }
        });
    },

    sameElements(arr1, arr2, strict = true, callback) {
        if (arr1.length !== arr2.length) {
            return false;
        }

        if (strict) {
            const getValue = ArrayUtil._valueFunc(callback);

            return arr1.every((a, i) => {
                const b = arr2[i];
                return getValue(a) === getValue(b);
            });
        }

        const aFreq = ArrayUtil.frequency(arr1, callback),
            bFreq = ArrayUtil.frequency(arr2, callback);

        if (aFreq.size !== bFreq.size) {
            return false;
        }

        for (const [val, count] of aFreq) {
            if (bFreq.get(val) !== count) {
                return false;
            }
        }

        return true;
    },

    diff: (oldArray, newArray, callback) => {
        const getValue = ArrayUtil._valueFunc(callback),
            counts = new Map();

        const shared = [],
            removed = [],
            added = [];

        for (const item of oldArray) {
            const value = getValue(item);
            counts.set(value, (counts.get(value) || 0) + 1);
        }

        for (const item of newArray) {
            const value = getValue(item),
                count = counts.get(value) || 0;

            if (count > 0) {
                counts.set(value, count - 1);
                shared.push(item);
            } else {
                added.push(item);
            }
        }

        for (const item of oldArray) {
            const value = getValue(item),
                count = counts.get(value) || 0;

            if (count > 0) {
                counts.set(value, count - 1);
                removed.push(item);
            }
        }

        return { shared, removed, added };
    },

    sort: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback);

        return array.sort((a, b) => {
            const a_val = getValue(a),
                b_val = getValue(b);

            if (typeof a_val === "number" && typeof b_val === "number") {
                return a_val - b_val;
            }

            return a_val.localeCompare(b_val, undefined, {
                numeric: true,
                sensitivity: "base"
            });
        });
    },

    groupBy: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback),
            groups = Object.create(null);

        let i = 0;

        for (const item of array) {
            const key = getValue(item, i++);

            groups[key] ??= [];
            groups[key].push(item);
        }

        return groups;
    },

    groupByMap: (array, callback) => {
        const getValue = ArrayUtil._valueFunc(callback),
            groups = new Map();

        let i = 0;

        for (const item of array) {
            const key = getValue(item, i++);

            let group = groups.get(key);

            if (typeof group === "undefined") {
                group = [];
                groups.set(key, group);
            }

            group.push(item);
        }

        return groups;
    },

    split: (array, callback) => {
        return array.reduce(
            (acc, item, i) => {
                const idx = Number(callback(item, i));

                while (acc.length <= idx) {
                    acc.push([]);
                }

                acc[idx].push(item);
                return acc;
            },
            [[], []]
        );
    },

    zip: (arr1, arr2) => {
        const len = Math.min(arr1.length, arr2.length);
        return Array.from({ length: len }, (_, i) => [arr1[i], arr2[i]]);
    },

    removeItem: (array, item, callback) => {
        const idx = ArrayUtil._indexFunc(array, item);

        if (idx < 0 || idx >= array.length) {
            return [false, undefined];
        }

        const getRemoved = () => array.splice(idx, 1)[0];

        if (typeof callback !== "function") {
            return [true, getRemoved()];
        }

        return Util.maybeAsyncThen(
            () => callback(idx, array),
            shouldDelete => (shouldDelete ? [true, getRemoved()] : [false, undefined])
        );
    },

    maybeAsyncForEach: (array, callback) => {
        let length = array.length,
            i = 0;

        let ret,
            loopPromise = false;

        for (; i < length; i++) {
            const item = array[i];
            ret = callback(item, i);

            if (TypeTester.isPromise(ret)) {
                loopPromise = true;
                i++;

                break;
            }
        }

        if (loopPromise) {
            return (async () => {
                ret = await ret;

                for (; i < length; i++) {
                    const item = array[i];
                    await callback(item, i);
                }
            })();
        }
    },

    wipeArray: (array, callback, options) => {
        const length = array.length;

        if (typeof callback !== "function") {
            array.length = 0;
            return length;
        }

        const reverse = Boolean(options?.reverse);

        let loopPromise = false;

        let i = 0,
            j,
            n = 0;

        const keep = [],
            wipeAndPush = () => {
                if (reverse) {
                    keep.reverse();
                }

                array.length = 0;
                array.push(...keep);
            };

        let item, idx, ret;

        const deleteItem = () => {
            if (ret ?? true) {
                n++;
            } else {
                keep.push(item);
            }
        };

        for (; i < length; i++) {
            idx = reverse ? length - 1 - i : i;
            item = array[idx];
            ret = callback(item, idx);

            if (TypeTester.isPromise(ret)) {
                loopPromise = true;
                j = i;

                break;
            }

            deleteItem();
        }

        if (loopPromise) {
            return (async () => {
                for (; j < length; j++) {
                    idx = reverse ? length - 1 - j : j;
                    item = array[idx];

                    ret = await (j === i ? ret : callback(item, idx));
                    deleteItem();
                }

                wipeAndPush();
                return n;
            })();
        } else {
            wipeAndPush();
            return n;
        }
    },

    maxLength: (array, lengthType = LengthTypes.string) => {
        return Math.max(...array.map(x => Util.getLength(x, lengthType)));
    },

    toBuffer: (data, encoding = "utf8") => {
        if (data == null) {
            return Buffer.alloc(0);
        } else if (Buffer.isBuffer(data)) {
            return data;
        } else if (ArrayBuffer.isView(data)) {
            return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
        } else if (data instanceof ArrayBuffer) {
            return Buffer.from(data);
        } else if (typeof data === "string") {
            return Buffer.from(data, encoding);
        } else if (Array.isArray(data)) {
            return Buffer.from(data);
        } else if (TypeTester.isObject(data)) {
            if (Array.isArray(data.data)) {
                return Buffer.from(data.data);
            } else {
                return Buffer.from(Object.values(data));
            }
        } else {
            return Buffer.from(data);
        }
    },

    toUint8Array: (data, encoding = "utf8") => {
        if (data == null) {
            return new Uint8Array(0);
        } else if (data.constructor === Uint8Array) {
            return data;
        } else if (TypeTester.isTypedArray(data)) {
            return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        } else if (data instanceof ArrayBuffer) {
            return new Uint8Array(data);
        } else if (typeof data === "string") {
            return new TextEncoder(encoding).encode(data);
        } else if (Array.isArray(data)) {
            return Uint8Array.from(data);
        } else if (TypeTester.isObject(data)) {
            if (Array.isArray(data.data)) {
                return Uint8Array.from(data.data);
            } else {
                return Uint8Array.from(Object.values(data));
            }
        } else {
            return Uint8Array.from(data);
        }
    },

    _indexFunc: (array, item) => {
        switch (typeof item) {
            case "number":
                return item;
            case "function":
                const callback = item;
                return array.findIndex(callback);
            default:
                return array.indexOf(item);
        }
    },
    _valueFunc: callback => {
        switch (typeof callback) {
            case "string":
                const propName = callback;
                return obj => obj[propName];
            case "function":
                return callback;
            default:
                return val => val;
        }
    },
    _fallbackFunc: fallback => {
        return typeof fallback === "function" ? fallback : () => fallback;
    }
});

export default ArrayUtil;
