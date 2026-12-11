import FormattedText from "./FormattedText.js";
import TextFormat from "./TextFormat.js";
import TextFormats from "./TextFormats.js";
import TextOperation from "./TextOperation.js";
import TextOperations from "./TextOperations.js";
import TextKinds from "./TextKinds.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextValue } from "./FormattedText.js" */
/**
 * @typedef {{
 *     (strings: TemplateStringsArray, ...values: TextValue[]): FormattedText;
 *     (mode: boolean|string): (strings: TemplateStringsArray, ...values: TextValue[]) => string;
 * }} TextTemplate
 */

class TextFormatter {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const { operations, formats } = options;

        if (!Array.isArray(operations) || !Array.isArray(formats) || Util.empty(formats)) {
            throw new UtilError("Text formatter requires operation and output format maps");
        }

        this._operations = new Map();
        this._formats = new Map();

        const helpers = Object.create(null);
        this._registerOperations(operations, helpers);

        const emitters = Array.from(this._operations.values(), operation => operation.emit);
        this._portableFormat = { name: "plain", ref: new TextFormat(), emitters };

        this._registerFormats(formats);

        helpers.fmt = this._template.bind(this);
        this.helpers = Object.freeze(helpers);
    }

    render(value, mode, limit) {
        const format = this._getFormat(mode);

        if (typeof limit !== "undefined" && (!Number.isSafeInteger(limit) || limit < 0)) {
            throw new UtilError("Text limit must be a nonnegative integer", limit);
        }

        return this._write(this.normalize(value), format, limit);
    }

    renderPortable(value) {
        return this._write(this.normalize(value), this._portableFormat);
    }

    normalize(value) {
        return value instanceof FormattedText ? value : this._literal.normalize(this, [value]);
    }

    inline(value) {
        value = this.normalize(value);

        if (value instanceof FormattedText && value.kind !== TextKinds.inline) {
            throw new UtilError("Inline text cannot contain a block or list item");
        }

        return value;
    }

    _registerOperations(operations, helpers) {
        for (const definitions of operations) {
            if (!TypeTester.isPlainObject(definitions)) {
                throw new UtilError("Invalid text operation map");
            }

            for (const [name, definition] of Object.entries(definitions)) {
                if (this._operations.has(name)) {
                    throw new UtilError("Duplicate text operation", name);
                }

                const operation = new TextOperation(
                    name,
                    definition,
                    this._operations.size,
                    definition === TextOperations[name]
                );
                this._operations.set(name, operation);
                helpers[name] = (...args) => operation.compose(this, args);
            }
        }

        if (!this._operations.has("literal") || !this._operations.has("join")) {
            throw new UtilError("Text formatter requires literal and join operations");
        }

        this._literal = this._operations.get("literal");
    }

    _registerFormats(formats) {
        for (const definitions of formats) {
            if (!TypeTester.isPlainObject(definitions)) {
                throw new UtilError("Invalid text format map");
            }

            for (const [name, definition] of Object.entries(definitions)) {
                this._registerFormat(name, definition);
            }
        }

        if (Util.empty(this._formats)) {
            throw new UtilError("Text formatter requires an output format");
        }
    }

    _compileEmitters(name, overrides, trusted) {
        if (Util.empty(overrides)) {
            return this._portableFormat.emitters;
        }

        const emitters = [...this._portableFormat.emitters];

        for (const [key, emit] of Object.entries(overrides)) {
            const operation = this._operations.get(key);

            if (typeof operation === "undefined" || typeof emit !== "function") {
                throw new UtilError("Invalid text format override", { format: name, operation: key });
            }

            emitters[operation.slot] = TextOperation.syncCallback(emit, key, trusted);
        }

        return emitters;
    }

    _registerFormat(name, definition) {
        if (!Util.nonemptyString(name) || this._formats.has(name)) {
            throw new UtilError("Duplicate or invalid text output format name", name);
        }

        if (!TypeTester.isPlainObject(definition)) {
            throw new UtilError("Invalid text output format", name);
        }

        const Ref = definition.ref;

        if (Ref !== TextFormat && !(Ref?.prototype instanceof TextFormat)) {
            throw new UtilError("Invalid text output format", name);
        } else if (!TypeTester.isPlainObject(Ref.operations)) {
            throw new UtilError("Invalid text format override map", name);
        }

        const ref = new Ref();

        if (typeof ref.writeLiteral !== "function" || typeof ref.createWriter !== "function") {
            throw new UtilError("Invalid text output format writer", name);
        }

        const emitters = this._compileEmitters(name, Ref.operations, definition === TextFormats[name]),
            format = { name, ref, emitters };

        format.tag = (strings, ...values) => this._write(this._compose(strings, values), format);
        this._formats.set(name, format);
    }

    _getFormat(mode) {
        if (typeof mode === "boolean") {
            mode = mode ? "discord" : "plain";
        }

        const format = this._formats.get(mode);

        if (typeof format === "undefined") {
            throw new UtilError("Unknown text output format", mode);
        }

        return format;
    }

    _write(value, format, limit) {
        const { name, ref, emitters } = format;

        let foreignSlots;

        const emit = (text, out) => {
            let slot = text.operation.slot;

            if (text.formatter !== this) {
                foreignSlots ??= new Map();
                slot = this._foreignSlot(text.operation, foreignSlots);
            }

            text._emit(emitters[slot], out);
        };

        const writer = ref.createWriter(
            name,
            emit,
            emitters[this._literal.slot],
            text => this._write(text, this._portableFormat),
            limit
        );

        writer.value(value);
        return writer.finish();
    }

    /**
     * @param {TemplateStringsArray|boolean|string} strings
     * @param {...TextValue} values
     */
    _template(strings, ...values) {
        if (Array.isArray(strings) && Array.isArray(strings.raw)) {
            return this._compose(strings, values);
        }

        return this._getFormat(strings).tag;
    }

    _compose(strings, values) {
        return this.helpers.join(this._templateParts(strings, values));
    }

    *_templateParts(strings, values) {
        for (let i = 0; i < values.length; i++) {
            yield strings[i];
            yield values[i];
        }

        yield strings[values.length];
    }

    _foreignSlot(foreign, slots) {
        const existing = slots.get(foreign);

        if (typeof existing !== "undefined") {
            return existing;
        }

        const operation = this._operations.get(foreign.name);

        if (operation?.definition !== foreign.definition) {
            throw new UtilError("Text operation does not belong to this catalogue", foreign.name);
        }

        slots.set(foreign, operation.slot);
        return operation.slot;
    }
}

export default TextFormatter;
