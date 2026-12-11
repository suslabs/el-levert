import { types } from "node:util";

import FormattedText from "./FormattedText.js";
import TextKinds from "./TextKinds.js";

import TypeTester from "../../util/TypeTester.js";

import UtilError from "../../errors/UtilError.js";

class TextOperation {
    static syncCallback(cb, name, trusted = false) {
        if (typeof cb !== "function" || types.isAsyncFunction(cb)) {
            throw new UtilError("Text operation requires a synchronous callback", name);
        }

        if (trusted) {
            return cb;
        }

        return function (...args) {
            const result = cb.apply(this, args);

            if (TypeTester.isPromise(result)) {
                Promise.resolve(result).catch(() => {});
                throw new UtilError("Text operation must be synchronous", name);
            }

            return result;
        };
    }

    static scalar(value) {
        switch (typeof value) {
            case "string":
                return value;
            case "number":
            case "boolean":
            case "bigint":
                return String(value);
            default:
                throw new UtilError("Text must be a string, number, boolean, bigint, or formatted value", value);
        }
    }

    constructor(name, definition, slot, trusted) {
        if (!TextOperation._nameRegex.test(name) || TextOperation._reservedNames.has(name)) {
            throw new UtilError("Invalid text operation name", name);
        } else if (!TypeTester.isPlainObject(definition)) {
            throw new UtilError("Invalid text operation definition", name);
        }

        const { kind, ref, emit, boundary = true } = definition;

        if (!TextKinds.has(kind) && typeof kind !== "function") {
            throw new UtilError("Invalid text operation kind", name);
        } else if (typeof ref !== "function" || typeof emit !== "function") {
            throw new UtilError("Text operation requires normalization and emission callbacks", name);
        } else if (typeof boundary !== "boolean") {
            throw new UtilError("Invalid text operation boundary", name);
        }

        this.name = name;
        this.definition = definition;
        this.slot = slot;

        this._normalize = TextOperation.syncCallback(ref, name, trusted);
        this._validateLiteral = name === "literal" && !trusted;
        this.emit = TextOperation.syncCallback(emit, name, trusted);

        this.kind = typeof kind === "function" ? TextOperation.syncCallback(kind, name, trusted) : kind;
        this.boundary = boundary;

        Object.freeze(this);
    }

    normalize(formatter, args) {
        const data = this._normalize.apply(formatter, args);

        if (this._validateLiteral && typeof data !== "string") {
            throw new UtilError("Literal normalization must return a string", this.name);
        }

        return data;
    }

    compose(formatter, args) {
        const data = this.normalize(formatter, args);

        let kind = this.kind;

        if (typeof kind === "function") {
            kind = kind(data);

            if (!TextKinds.has(kind)) {
                throw new UtilError("Invalid text operation result kind", this.name);
            }
        }

        return new FormattedText(formatter, this, data, kind);
    }

    static _nameRegex = /^[a-z][A-Za-z0-9]*$/;
    static _reservedNames = new Set(["fmt", "constructor"]);
}

export default TextOperation;
