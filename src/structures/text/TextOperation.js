import FormattedText from "./FormattedText.js";
import TextCallback from "./TextCallback.js";
import TextKinds from "./TextKinds.js";

import TypeTester from "../../util/TypeTester.js";

import UtilError from "../../errors/UtilError.js";

/** @template {(...args: any[]) => any} Ref
 * @typedef {Parameters<Ref> extends [unknown, ...infer Args] ? Args : never} TextPrepareArgs
 */

class TextOperation {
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

        const { kind, ref, prepare, emit } = definition,
            boundary = definition.boundary ?? true;

        const hasRef = typeof ref === "function",
            hasPrepare = typeof prepare === "function";

        if (!TextKinds.has(kind) && typeof kind !== "function") {
            throw new UtilError("Invalid text operation kind", name);
        } else if (hasRef === hasPrepare || typeof emit !== "function") {
            throw new UtilError("Text operation requires ref or prepare, and an emitter", name);
        } else if (typeof boundary !== "boolean") {
            throw new UtilError("Invalid text operation boundary", name);
        }

        this.name = name;
        this.definition = definition;
        this.slot = slot;

        const normalize = TextCallback.compile(hasRef ? ref : prepare, name, trusted);
        this._normalize = hasRef ? (_, args) => normalize(...args) : (formatter, args) => normalize(formatter, ...args);
        this._validateLiteral = name === "literal" && !trusted;
        this.emit = TextCallback.compile(emit, name, trusted);

        this.kind = typeof kind === "function" ? TextCallback.compile(kind, name, trusted) : kind;
        this.boundary = boundary;

        Object.freeze(this);
    }

    normalize(formatter, args) {
        const data = this._normalize(formatter, args);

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
