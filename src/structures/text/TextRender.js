import TextCallback from "./TextCallback.js";
import TextWriter from "./TextWriter.js";

import UtilError from "../../errors/UtilError.js";

class TextRender {
    constructor(formatter, operations, literalSlot, portable) {
        this._formatter = formatter;
        this._operations = operations;
        this._literalSlot = literalSlot;

        this._portable = portable;
        this._project = this._project.bind(this);
    }

    write(value, format, limit) {
        const writer = this._createWriter(format, limit);

        if (format.trusted) {
            return writer.render(value);
        } else if (!(writer instanceof TextWriter)) {
            throw new UtilError("Text format createWriter must return a TextWriter", format.name);
        }

        return TextCallback.result(writer.render(value), format.name, "Text writer render", true);
    }

    _createWriter(format, limit) {
        const { name, key, createWriter, writeLiteral, emitters } = format;

        return createWriter(
            {
                name,
                key,
                writeLiteral,
                emit: (text, out) => this._emit(text, out, emitters),
                emitLiteral: emitters[this._literalSlot],
                plain: this._project
            },
            limit
        );
    }

    _project(value) {
        this._portableWriters ??= [];

        const writers = this._portableWriters,
            writer = writers.pop() ?? this._createWriter(this._portable);

        try {
            return writer.render(value);
        } finally {
            writer.reset();
            writers.push(writer);
        }
    }

    _emit(text, out, emitters) {
        const operation = text.operation,
            slot = text.formatter === this._formatter ? operation.slot : this._foreignSlot(operation);

        text._emit(emitters[slot], out);
    }

    _foreignSlot(foreign) {
        this._foreignSlots ??= new Map();

        const existing = this._foreignSlots.get(foreign);

        if (typeof existing !== "undefined") {
            return existing;
        }

        const operation = this._operations.get(foreign.name);

        if (operation?.definition !== foreign.definition) {
            throw new UtilError("Text operation does not belong to this catalogue", foreign.name);
        }

        this._foreignSlots.set(foreign, operation.slot);
        return operation.slot;
    }
}

export default TextRender;
