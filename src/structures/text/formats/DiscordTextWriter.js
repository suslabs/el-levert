import TextWriter from "../TextWriter.js";

import Util from "../../../util/Util.js";

class DiscordTextWriter extends TextWriter {
    constructor(binding, limit) {
        super(binding);

        this._styles = [];
        this._opened = [];
        this._space = "";

        if (typeof limit !== "undefined") {
            this._fit = DiscordTextWriter._createFit(limit);
            this._recordLiteral = this._recordFit.bind(this, true);
        }
    }

    render(value) {
        try {
            return super.render(value);
        } catch (err) {
            if (err !== DiscordTextWriter._overflow) {
                throw err;
            }

            return this._truncated();
        }
    }

    reset() {
        super.reset();

        this._styles.length = 0;
        this._opened.length = 0;
        this._space = "";

        if (typeof this._fit !== "undefined") {
            this._fit = DiscordTextWriter._createFit(this._fit.limit);
        }
    }

    style(style, value) {
        this._flush();

        if (this._styles.includes(style)) {
            this.value(value);
            return;
        }

        let idx = this._styles.length;

        while (idx > 0 && this._styles[idx - 1].order > style.order) {
            idx--;
        }

        this._styles.splice(idx, 0, style);

        try {
            this.value(value);
            this._flush();
        } finally {
            this._styles.splice(idx, 1);
        }
    }

    atomic(cb) {
        if (typeof this._fit === "undefined") {
            cb();
            return;
        }

        this._flush();
        this._fit.atomic++;

        try {
            cb();
        } finally {
            this._fit.atomic--;
        }

        this._recordFit(false);
    }

    line(count = 1) {
        this._flushStyles();
        super.line(count);
    }

    prefix(first, next, cb, options) {
        super.prefix(
            first,
            next,
            () => {
                cb();
                this._flushStyles();
            },
            options
        );
    }

    finish() {
        this._flushStyles();

        if (typeof this._fit !== "undefined") {
            this._measureFit();

            if (this._fit.size > this._fit.limit) {
                return this._truncated();
            }
        }

        return this._chunks.join("");
    }

    static _overflow = Symbol("Text limit exceeded");
    static _paragraphBreak = /(\r?\n(?:[\t ]*\r?\n)+)/;
    static _ellipsis = "...";

    static _createFit(limit) {
        return { limit, size: 0, index: 0, atomic: 0, boundary: null };
    }

    _block(value) {
        this._flushStyles();
        super._block(value);
    }

    _append(text, literal = false) {
        this._writeBreaks(text);

        if (Util.empty(this._styles) && Util.empty(this._opened) && Util.empty(this._space)) {
            this._writeRun(text, literal);
        } else {
            for (const part of text.split(DiscordTextWriter._paragraphBreak)) {
                if (!Util.empty(part)) {
                    this._writeStyledRun(part, literal);
                }
            }
        }
    }

    _writeBreaks(text) {
        if (this._breaks > 0) {
            this._syncStyles([]);
        }

        super._writeBreaks(text);
    }

    _writeStyledRun(text, literal) {
        const start = text.search(/\S/);

        if (start === -1) {
            this._writeTrailingSpace(text);
            return;
        }

        const leading = text.slice(0, start);

        this._closeStyles(leading.includes("\n") ? [] : this._styles);
        this._flushSpace();

        if (!Util.empty(leading)) {
            this._writeRun(leading, false);
        }

        this._openStyles(this._styles);

        const end = text.trimEnd().length;
        this._writeRun(text.slice(start, end), literal);

        const trailing = text.slice(end);

        if (!Util.empty(trailing)) {
            this._writeTrailingSpace(trailing);
        }
    }

    _writeRun(text, literal) {
        this._write(text, literal ? this._recordLiteral : undefined);

        if (!literal && typeof this._fit !== "undefined") {
            this._recordFit(false);
        }
    }

    _flushStyles() {
        this._flush();
        this._syncStyles([]);
    }

    _writeTrailingSpace(space) {
        if (space.includes("\n")) {
            this._syncStyles([]);
            this._writeRun(space, false);
            return;
        }

        this._closeStyles(this._styles);

        if (Util.empty(this._opened)) {
            this._flushSpace();
            this._writeRun(space, false);
        } else {
            this._space += space;
        }
    }

    _flushSpace() {
        if (!Util.empty(this._space)) {
            const space = this._space;
            this._space = "";
            this._writeRun(space, false);
        }
    }

    _syncStyles(styles) {
        this._closeStyles(styles);
        this._flushSpace();
        this._openStyles(styles);
    }

    _openStyles(styles) {
        for (let i = this._opened.length; i < styles.length; i++) {
            this._write(styles[i].open);
            this._opened.push(styles[i]);
        }
    }

    _closeStyles(styles) {
        let i = 0;

        while (i < styles.length && this._opened[i] === styles[i]) {
            i++;
        }

        for (let idx = this._opened.length - 1; idx >= i; idx--) {
            this._write(this._opened[idx].close);
        }

        this._opened.length = i;
    }

    _measureFit() {
        const fit = this._fit;

        for (; fit.index < this._chunks.length; fit.index++) {
            fit.size += this._chunks[fit.index].length;
        }
    }

    _recordFit(literal) {
        const fit = this._fit;

        if (fit.atomic > 0) {
            return;
        }

        const previous = fit.index;
        this._measureFit();

        if (previous === fit.index) {
            return;
        }

        let close = "";

        for (let i = this._opened.length - 1; i >= 0; i--) {
            close += this._opened[i].close;
        }

        const index = fit.index - 1,
            last = this._chunks[index];

        const available = fit.limit - DiscordTextWriter._ellipsis.length - close.length - (fit.size - last.length);

        if (available >= last.length) {
            fit.boundary = { index, length: last.length, close };
        } else if (literal && available > 0) {
            const ending = last.slice(0, available).match(/\\+$|[\uD800-\uDBFF]$/u),
                length = available - (ending === null ? 0 : Util.first(ending).length % 2);

            if (length > 0) {
                fit.boundary = { index, length, close };
            }
        }

        if (fit.size + close.length > fit.limit) {
            throw DiscordTextWriter._overflow;
        }
    }

    _truncated() {
        const { boundary, limit } = this._fit;

        if (boundary === null) {
            return DiscordTextWriter._ellipsis.slice(0, limit);
        }

        const { index, length, close } = boundary;
        return (
            this._chunks.slice(0, index).join("") +
            this._chunks[index].slice(0, length) +
            close +
            DiscordTextWriter._ellipsis
        );
    }
}

export default DiscordTextWriter;
