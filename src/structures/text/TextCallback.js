import { types } from "node:util";

import TypeTester from "../../util/TypeTester.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

class TextCallback {
    static compile(cb, name, trusted, label = "Text operation", options) {
        if (typeof cb !== "function" || types.isAsyncFunction(cb)) {
            throw new UtilError(`${label} requires a synchronous callback`, name);
        }

        options = ObjectUtil.guaranteeObject(options);
        const { receiver, string = false } = options;

        if (trusted) {
            return typeof receiver === "undefined" ? cb : cb.bind(receiver);
        }

        return (...args) => TextCallback.result(cb.apply(receiver, args), name, label, string);
    }

    static result(value, name, label, string = false) {
        if (TypeTester.isPromise(value)) {
            Promise.resolve(value).catch(() => {});
            throw new UtilError(`${label} must be synchronous`, name);
        } else if (string && typeof value !== "string") {
            throw new UtilError(`${label} must return a string`, name);
        }

        return value;
    }
}

export default TextCallback;
