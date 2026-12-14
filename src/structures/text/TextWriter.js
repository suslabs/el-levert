import FormattedText from "./FormattedText.js";
import TextCallback from "./TextCallback.js";
import TextOperation from "./TextOperation.js";
import TextKinds from "./TextKinds.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

class TextWriter {
    constructor(binding) {
        this.mode = binding.name;
        this.formatKey = binding.key;

        this._writeLiteral = binding.writeLiteral;
        this._emit = binding.emit;
        this._emitLiteral = binding.emitLiteral;
        this._plain = binding.plain;

        this._chunks = [];
        this._literals = [];
        this._prefixes = [];

        this._resetLayout();
    }

    render(value) {
        const result = this.value(value);

        if (this.value !== TextWriter.prototype.value) {
            TextCallback.result(result, this.mode, "Text writer value");
        }

        return this.finish();
    }

    reset() {
        this._chunks.length = 0;
        this._literals.length = 0;
        this._prefixes.length = 0;

        this._resetLayout();
    }

    value(value) {
        if (!(value instanceof FormattedText)) {
            const text = typeof value === "string" ? value : TextOperation.scalar(value);
            this._emitLiteral(text, this);
            return;
        }

        switch (value.kind) {
            case TextKinds.inline:
                this._emit(value, this);
                break;
            case TextKinds.block:
                if (!value.operation.boundary) {
                    this._emit(value, this);
                    break;
                }

                this._block(value);
                break;
            case TextKinds.item:
                throw new UtilError("List item must be placed inside a list");
        }
    }

    item(value) {
        if (value instanceof FormattedText && value.kind === TextKinds.item) {
            this._emit(value, this);
        } else {
            this.value(value);
        }
    }

    literal(text) {
        if (!Util.empty(text)) {
            this._literals.push(text);
        }
    }

    syntax(text) {
        if (!Util.empty(text)) {
            this._flush();
            this._append(text);
        }
    }

    line(count = 1) {
        this._flush();
        this._breaks = Math.max(this._breaks, count);
    }

    singleLine(value) {
        this._flush();
        this._inlineDepth++;

        try {
            this.value(value);
            this._flush();
        } finally {
            this._inlineDepth--;
        }
    }

    prefix(first, next, cb, options) {
        options = ObjectUtil.guaranteeObject(options);

        const blank = options.blank ?? false,
            empty = options.empty ?? false;

        this._flush();

        const state = { first, next, blank, pending: true };

        this._prefixes.push(state);

        try {
            cb();
            this._flush();

            if (empty && state.pending) {
                this._writeBreaks("");
                this._writeLine("");
            }
        } finally {
            this._prefixes.pop();
        }
    }

    plain(value) {
        return this._plain(value);
    }

    finish() {
        this._flush();
        return this._chunks.join("");
    }

    static _lineBreaks = Object.freeze(["\r\n", "\n"]);

    static _countBreaks(text, fromEnd = false, max = Infinity) {
        let pos = fromEnd ? text.length : 0,
            count = 0;

        while (count < max && (fromEnd ? pos > 0 : pos < text.length)) {
            const br = TextWriter._lineBreaks.find(sep =>
                fromEnd ? text.endsWith(sep, pos) : text.startsWith(sep, pos)
            );

            if (typeof br === "undefined") {
                break;
            }

            pos += fromEnd ? -br.length : br.length;
            count++;
        }

        return [count, pos];
    }

    _resetLayout() {
        this._breaks = 0;
        this._trailing = 0;
        this._atStart = true;
        this._inlineDepth = 0;
    }

    _block(value) {
        this._flush();

        const breaks = this._breaks,
            chunkCount = this._chunks.length;

        this._breaks = Math.max(breaks, 1);
        this._emit(value, this);
        this._flush();

        this._breaks = this._chunks.length === chunkCount ? breaks : Math.max(this._breaks, 1);
    }

    _flush() {
        if (Util.empty(this._literals)) {
            return;
        }

        const text = Util.single(this._literals) ? Util.first(this._literals) : this._literals.join("");
        this._literals.length = 0;

        this._append(this._writeLiteral(text, this._atStart || this._breaks > 0), true);
    }

    _append(text) {
        this._writeBreaks(text);
        this._write(text);
    }

    _writeBreaks(text) {
        if (this._breaks === 0) {
            return;
        }

        const missing = this._breaks - this._trailing,
            [existing] = TextWriter._countBreaks(text, false, missing);

        if (!Util.empty(this._chunks) && existing < missing) {
            this._write("\n".repeat(missing - existing));
        }

        this._breaks = 0;
    }

    _write(text, onChunk) {
        if (Util.empty(text)) {
            return;
        }

        if (this._inlineDepth > 0 && /[\r\n]/.test(text)) {
            throw new UtilError("Text must fit on one line");
        }

        if (Util.empty(this._prefixes)) {
            this._chunks.push(text);
            this._trackLine(text);
            onChunk?.();
        } else if (!text.includes("\n") || TextWriter._lineBreaks.includes(text)) {
            this._writeLine(text);
            onChunk?.();
        } else {
            for (const part of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
                this._writeLine(Util.first(part));
                onChunk?.();
            }
        }
    }

    _writeLine(line) {
        if (this._atStart) {
            for (const prefix of this._prefixes) {
                if (!TextWriter._lineBreaks.includes(line) || prefix.blank) {
                    this._chunks.push(prefix.pending ? prefix.first : prefix.next);
                    prefix.pending = false;
                }
            }
        }

        if (Util.empty(line)) {
            this._atStart = false;
            this._trailing = 0;
            return;
        }

        this._chunks.push(line);
        this._trackLine(line);
    }

    _trackLine(text) {
        const [breaks, end] = TextWriter._countBreaks(text, true);

        this._atStart = breaks > 0;
        this._trailing = end === 0 ? this._trailing + breaks : breaks;
    }
}

export default TextWriter;
