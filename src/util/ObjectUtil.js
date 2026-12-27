import Util from "./Util.js";
import TypeTester from "./TypeTester.js";
import ArrayUtil from "./ArrayUtil.js";

import AssignPropertyTypes from "./AssignPropertyTypes.js";

import UtilError from "../errors/UtilError.js";

const ObjectUtil = Object.freeze({
    filterObject: (obj, keyFunc, valFunc) => {
        keyFunc ??= () => true;
        valFunc ??= () => true;

        const entries = Object.entries(obj),
            filtered = entries.filter(([key, value], i) => keyFunc(key, i) && valFunc(value, i));

        return Object.fromEntries(filtered);
    },

    rewriteObject: (obj, keyFunc, valFunc) => {
        keyFunc ??= key => key;
        valFunc ??= value => value;

        const entries = Object.entries(obj),
            newEntries = entries.map(([key, value], i) => [keyFunc(key, i), valFunc(value, i)]);

        return Object.fromEntries(newEntries);
    },

    removeUndefinedValues: obj => {
        return ObjectUtil.filterObject(obj, null, value => typeof value !== "undefined");
    },

    reverseObject: obj => {
        return Object.fromEntries(Object.entries(obj).map(([key, value]) => [value, key]));
    },

    parseJson: (value, fallback) => {
        const getFallback = err => {
            if (typeof fallback === "function") {
                return fallback(err);
            }

            return TypeTester.isObject(fallback) || Array.isArray(fallback) ? structuredClone(fallback) : fallback;
        };

        if (typeof value !== "string") {
            return value ?? getFallback(new TypeError("Expected JSON string"));
        }

        try {
            return JSON.parse(value);
        } catch (err) {
            return getFallback(err);
        }
    },

    guaranteeObject: (obj, fallback = {}, key = null) => {
        if (TypeTester.isObject(obj)) {
            return obj;
        }

        if (typeof fallback === "string") {
            key = fallback;
            fallback = {};
        }

        if (Util.nonemptyString(key) && obj != null) {
            return { [key]: obj };
        }

        return fallback;
    },

    _isGetterOnly: (obj, key) =>
        typeof Object.prototype.__lookupGetter__.call(obj, key) === "function" &&
        typeof Object.prototype.__lookupSetter__.call(obj, key) === "undefined",

    setValuesWithDefaults: (target, source, defaults = {}, filter = true) => {
        source = ObjectUtil.guaranteeObject(source);

        const defaultKeys = Object.keys(defaults);

        let keys;

        if (filter) {
            keys = new Set([...Object.keys(source), ...defaultKeys]);
        } else {
            keys = defaultKeys.filter(key => source[key] == null);
            Object.assign(target, source);
        }

        const filterKey = typeof filter === "function" ? filter : null;

        for (const key of keys) {
            let value;

            if (filter) {
                if (ObjectUtil._isGetterOnly(target, key) || (filterKey !== null && !filterKey(key))) {
                    continue;
                }

                if (Object.prototype.propertyIsEnumerable.call(source, key)) {
                    value = source[key];
                }
            }

            if (value == null && Object.prototype.propertyIsEnumerable.call(defaults, key)) {
                const fallback = defaults[key];
                value = TypeTester.isObject(fallback) ? structuredClone(fallback) : fallback;
            }

            target[key] = value;
        }

        return target;
    },

    getBooleanOptions: (options, defaults = {}, objectDefaults = defaults) => {
        if (typeof defaults === "boolean") {
            defaults = Object.fromEntries(Object.keys(objectDefaults).map(key => [key, defaults]));
        }

        if (typeof options === "boolean") {
            return Object.fromEntries(Object.keys(defaults).map(key => [key, options]));
        }

        return ObjectUtil.setValuesWithDefaults({}, ObjectUtil.guaranteeObject(options, defaults), objectDefaults);
    },

    assign: (target, source, options, props) => {
        let _enum, nonenum, both, keys;

        if (options == null) {
            options = [AssignPropertyTypes.both];
            both = true;
        } else {
            options = ArrayUtil.guaranteeArray(options).map(option =>
                TypeTester.normalizeEnum(option, AssignPropertyTypes, "property options", UtilError)
            );

            both = options.includes(AssignPropertyTypes.both);
            keys = options.includes(AssignPropertyTypes.keys);
        }

        if (options.length < 1) {
            throw new UtilError("Invalid property options", options);
        } else if (keys) {
            return Object.assign(target, source);
        } else if (both) {
            _enum = nonenum = true;
        } else {
            _enum = options.includes(AssignPropertyTypes.enum);
            nonenum = options.includes(AssignPropertyTypes.nonenum);

            both = _enum && nonenum;
        }

        const allDescriptors = (desc => Reflect.ownKeys(desc).map(key => [key, desc[key]]))(
            Object.getOwnPropertyDescriptors(source)
        );

        let descriptors = [];

        if (both) {
            descriptors = allDescriptors;
        } else {
            descriptors = allDescriptors.filter(([, desc]) => (_enum ? desc.enumerable : !desc.enumerable));
        }

        if (TypeTester.isObject(props)) {
            descriptors = descriptors.map(([key, desc]) => [key, { ...desc, ...props }]);
        }

        descriptors = Object.fromEntries(descriptors);
        Object.defineProperties(target, descriptors);

        return target;
    },

    shallowClone: (obj, options = AssignPropertyTypes.keys) => {
        if (Array.isArray(obj)) {
            return [...obj];
        }

        const clone = Object.create(Object.getPrototypeOf(obj));
        return ObjectUtil.assign(clone, obj, options);
    },

    defineProperty(obj, factory, ...args) {
        const props = ArrayUtil.guaranteeArray(factory(...args)).filter(Boolean);

        for (const prop of props) {
            let { propName, desc } = prop;

            if (!Util.nonemptyString(propName) || !TypeTester.isObject(desc)) {
                throw new UtilError("Invalid property recieved from factory", prop);
            }

            desc = ObjectUtil.shallowClone(desc);
            desc.enumerable ??= false;
            desc.configurable ??= false;

            if ([desc.get, desc.set].every(val => typeof val === "undefined")) {
                desc.writable ??= false;
            } else {
                delete desc.writable;
            }

            Object.defineProperty(obj, propName, desc);
        }
    },

    resolveName: (target, own = false) => {
        const readClassName = cls => {
            if (typeof cls !== "function") {
                return "";
            }

            if (own && !Object.hasOwn(cls, "$name")) {
                return "";
            }

            const name = cls.$name;

            if (name == null) {
                return "";
            } else if (typeof name !== "string") {
                throw new TypeError("Name must be a string");
            }

            return name;
        };

        if (typeof target === "string") {
            return target;
        } else if (typeof target === "function") {
            return readClassName(target);
        } else if (target == null) {
            return "";
        } else if (target.name != null) {
            if (typeof target.name !== "string") {
                throw new TypeError("Name must be a string");
            }

            return target.name;
        } else {
            return readClassName(target.constructor);
        }
    },

    wipeObject: (obj, callback, options) => {
        if (typeof callback !== "function") {
            const keys = Object.keys(obj);
            keys.forEach(key => delete obj[key]);

            return keys.length;
        }

        options = ObjectUtil.guaranteeObject(options);

        const entries = Object.entries(obj),
            length = entries.length;

        if (options.reverse) {
            entries.reverse();
        }

        let loopPromise = false;

        let n = 0,
            i = 0,
            j;

        let key, item, ret;

        const deleteItem = () => {
            if (ret ?? true) {
                delete obj[key];
                n++;
            }
        };

        for (; i < length; i++) {
            [key, item] = entries[i];
            ret = callback(key, item, i);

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
                    [key, item] = entries[j];

                    ret = await (j === i ? ret : callback(key, item, j));
                    deleteItem();
                }

                return n;
            })();
        } else {
            return n;
        }
    }
});

export default ObjectUtil;
