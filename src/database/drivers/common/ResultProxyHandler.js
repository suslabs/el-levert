import { dataProps, infoProps, passthroughProps, targetProp } from "./ResultProperties.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";

const instances = new WeakMap();

function isProtectedProp(prop) {
    if (typeof prop !== "string") {
        return false;
    }

    if (prop.startsWith("_")) {
        const privProp = Util.after(prop, 0);

        if (privProp === targetProp || dataProps.includes(privProp)) {
            return true;
        }
    }

    return infoProps.includes(prop);
}

const ResultProxyHandler = Object.freeze({
    registerTarget: (target, instance) => {
        instances.set(target, instance);
    },

    get: (target, prop) => {
        const instance = instances.get(target) ?? target;

        if (passthroughProps.includes(prop)) {
            return FunctionUtil.bindIfFunction(instance[prop], instance);
        }

        if (typeof prop === "symbol") {
            return target[prop] ?? instance[prop];
        }

        if (typeof prop === "string") {
            if (prop.startsWith("_")) {
                const privProp = Util.after(prop, 0);

                if (privProp === targetProp) {
                    return instance;
                } else if (dataProps.includes(privProp)) {
                    return instance[privProp];
                }
            }

            if (infoProps.includes(prop)) {
                return instance.info[prop];
            }
        }

        if (Array.isArray(target)) {
            return Reflect.get(target, prop);
        }

        return target.data?.[prop];
    },

    set: (target, prop, newVal) => {
        const instance = instances.get(target) ?? target;

        if (passthroughProps.includes(prop)) {
            return Reflect.set(instance, prop, newVal);
        }

        if (typeof prop === "symbol") {
            if (Array.isArray(target)) {
                target[prop] = newVal;
                return true;
            }

            Object.defineProperty(target, prop, {
                configurable: true,
                writable: true,
                enumerable: false,
                value: newVal
            });

            return true;
        }

        if (isProtectedProp(prop)) {
            return false;
        }

        if (Array.isArray(target)) {
            return Reflect.set(target, prop, newVal);
        }

        if (!TypeTester.isObject(target.data)) {
            return false;
        }

        target.data[prop] = newVal;
        return true;
    },

    deleteProperty: (target, prop) => {
        const instance = instances.get(target) ?? target;

        if (passthroughProps.includes(prop)) {
            return Reflect.deleteProperty(instance, prop);
        }

        if (typeof prop === "symbol") {
            return Reflect.deleteProperty(target, prop);
        }

        if (isProtectedProp(prop)) {
            return false;
        }

        if (Array.isArray(target)) {
            return Reflect.deleteProperty(target, prop);
        }

        return delete target.data?.[prop];
    },

    has: (target, prop) => {
        const instance = instances.get(target) ?? target;

        if (typeof prop === "symbol" || passthroughProps.includes(prop)) {
            return prop in target || prop in instance;
        }

        if (Array.isArray(target)) {
            return prop in target || prop in instance.info;
        }

        return prop in instance.info || (TypeTester.isObject(target.data) && prop in target.data);
    },

    ownKeys: target => {
        if (Array.isArray(target)) {
            return Reflect.ownKeys(target);
        }

        return TypeTester.isObject(target.data) ? Reflect.ownKeys(target.data) : [];
    },

    getOwnPropertyDescriptor: (target, prop) => {
        if (Array.isArray(target)) {
            return Reflect.getOwnPropertyDescriptor(target, prop);
        }

        if (!TypeTester.isObject(target.data)) {
            return undefined;
        }

        const dataProp = Reflect.getOwnPropertyDescriptor(target.data, prop);

        if (dataProp) {
            dataProp.configurable = true;
        }

        return dataProp;
    }
});

export default ResultProxyHandler;
