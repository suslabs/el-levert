import FormattedText from "./FormattedText.js";
import TextCallback from "./TextCallback.js";
import TextFormat from "./TextFormat.js";
import { normalizeTextFormat, textFormatKey } from "./TextFormats.js";
import TextOperation from "./TextOperation.js";
import TextRender from "./TextRender.js";
import TextKinds from "./TextKinds.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import TypeTester from "../../util/TypeTester.js";

import UtilError from "../../errors/UtilError.js";

/** @import { TextValue } from "./FormattedText.js" */
/** @import { TextMode } from "./TextFormats.js" */
/**
 * @typedef {{
 *     (strings: TemplateStringsArray, ...values: TextValue[]): FormattedText;
 *     (mode: TextMode): (strings: TemplateStringsArray, ...values: TextValue[]) => string;
 * }} TextTemplate
 */

class TextFormatter {
    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const { operations, formats } = options,
            trusted = options.trusted ?? false;

        if (!Array.isArray(operations) || formats == null) {
            throw new UtilError("Text formatter requires operation maps and output format classes");
        }

        this._operations = new Map();
        this._formats = new Map();

        const helpers = Object.create(null);
        this._registerOperations(operations, helpers, trusted);

        const emitters = Array.from(this._operations.values(), operation => operation.emit);
        this._portableFormat = TextFormatter._createFormat(
            TextFormat.$name,
            TextFormat.$name,
            TextFormat,
            emitters,
            true
        );

        this._registerFormats(formats, trusted);

        if (Util.empty(this._formats)) {
            throw new UtilError("Text formatter requires an output format");
        }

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

    static _createFormat(name, key, Ref, emitters, trusted) {
        const receiver = new Ref();

        const createWriter = TextCallback.compile(receiver.createWriter, name, trusted, "Text format createWriter", {
            receiver
        });

        const writeLiteral = TextCallback.compile(receiver.writeLiteral, name, trusted, "Text format writeLiteral", {
            receiver,
            string: true
        });

        return { name, key, createWriter, writeLiteral, emitters, trusted };
    }

    _registerOperations(operations, helpers, trusted) {
        for (const definitions of operations) {
            if (!TypeTester.isPlainObject(definitions)) {
                throw new UtilError("Invalid text operation map");
            }

            for (const [name, definition] of Object.entries(definitions)) {
                if (this._operations.has(name)) {
                    throw new UtilError("Duplicate text operation", name);
                }

                const operation = new TextOperation(name, definition, this._operations.size, trusted);
                this._operations.set(name, operation);
                helpers[name] = (...args) => operation.compose(this, args);
            }
        }

        if (!this._operations.has("literal") || !this._operations.has("join")) {
            throw new UtilError("Text formatter requires literal and join operations");
        }

        this._literal = this._operations.get("literal");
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

            emitters[operation.slot] = TextCallback.compile(emit, key, trusted);
        }

        return emitters;
    }

    _registerFormats(formats, trusted) {
        if (Array.isArray(formats)) {
            for (const entry of formats) {
                this._registerFormats(entry, trusted);
            }
        } else if (TypeTester.isPlainObject(formats)) {
            for (const [name, Ref] of Object.entries(formats)) {
                this._registerFormat(name, Ref, trusted);
            }
        } else if (typeof formats === "function") {
            const name = Object.hasOwn(formats, "$name") ? formats.$name : null;
            this._registerFormat(name, formats, trusted);
        } else {
            throw new UtilError("Invalid text output format declaration");
        }
    }

    _registerFormat(name, Ref, trusted) {
        if (typeof Ref !== "function" || (Ref !== TextFormat && !(Ref.prototype instanceof TextFormat))) {
            throw new UtilError("Invalid text output format class");
        }

        const key = textFormatKey(name);

        if (key === null || this._formats.has(key)) {
            throw new UtilError("Duplicate or invalid text output format name", name);
        }

        const overrides = Ref.operations;

        if (!TypeTester.isPlainObject(overrides)) {
            throw new UtilError("Invalid text format override map", name);
        }

        const emitters = this._compileEmitters(name, overrides, trusted),
            format = TextFormatter._createFormat(name, key, Ref, emitters, trusted);
        format.tag = (strings, ...values) => this._write(this._compose(strings, values), format);
        this._formats.set(key, format);
    }

    _getFormat(mode) {
        const format = this._formats.get(normalizeTextFormat(mode));

        if (typeof format === "undefined") {
            throw new UtilError("Unknown text output format", mode);
        }

        return format;
    }

    _write(value, format, limit) {
        const render = new TextRender(this, this._operations, this._literal.slot, this._portableFormat);
        return render.write(value, format, limit);
    }

    /**
     * @param {TemplateStringsArray|TextMode} strings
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
}

export default TextFormatter;
