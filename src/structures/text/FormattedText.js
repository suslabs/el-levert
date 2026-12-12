/** @typedef {string|number|bigint|boolean} TextScalar */
/** @typedef {TextScalar|FormattedText} TextValue */
/** @import { TextMode } from "./TextFormats.js" */

class FormattedText {
    static materialize(value, mode) {
        return value instanceof FormattedText ? value.render(mode) : value;
    }

    constructor(formatter, operation, data, kind) {
        this.formatter = formatter;
        this.operation = operation;
        this.kind = kind;

        FormattedText._data.set(this, data);

        Object.freeze(this);
    }

    /**
     * @param {TextMode} mode
     * @param {number} [limit]
     */
    render(mode, limit) {
        return this.formatter.render(this, mode, limit);
    }

    toJSON() {
        return this.formatter.renderPortable(this);
    }

    static _data = new WeakMap();

    _emit(emit, out) {
        emit(FormattedText._data.get(this), out);
    }
}

export default FormattedText;
