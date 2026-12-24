import CommandToken from "./structs/CommandToken.js";
import CommandQuotedValue from "./structs/CommandQuotedValue.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

import ParserError from "../../errors/ParserError.js";

class CommandTextLexer {
    static quotes = ['"', "'"];
    static defaultSeparators = Object.freeze([" ", "\n"]);

    static normalizeSeparators(separators) {
        return separators == null
            ? [...this.defaultSeparators]
            : ArrayUtil.guaranteeArray(separators).filter(Util.nonemptyString);
    }

    static findPrefix(str, idx, list) {
        if (!Array.isArray(list)) {
            return null;
        }

        let match = null;

        for (const entry of list) {
            if (entry && entry.length > (match?.length ?? 0) && str.startsWith(entry, idx)) {
                match = entry;
            }
        }

        return match;
    }

    constructor(str, separators, quotes = CommandTextLexer.quotes) {
        this.str = String(str ?? "");
        this.separators = CommandTextLexer.normalizeSeparators(separators);
        this.quotes = quotes;

        this.idx = 0;
    }

    get done() {
        return this.idx >= this.str.length;
    }

    *[Symbol.iterator]() {
        let token = this.nextToken();

        while (token !== null) {
            yield token;
            token = this.nextToken();
        }
    }

    isSeparator(idx = this.idx) {
        return this._getSeparatorLength(idx) > 0;
    }

    skipSeparators() {
        let length = this._getSeparatorLength(this.idx);

        while (length > 0) {
            this.idx += length;
            length = this._getSeparatorLength(this.idx);
        }
    }

    nextToken(strict = true) {
        this.skipSeparators();
        return this.done ? null : this._readToken(strict);
    }

    lex() {
        let tokens = [],
            token = this.nextToken();

        while (token !== null) {
            tokens.push(token);
            token = this.nextToken();
        }

        return tokens;
    }

    peekToken(maxLen) {
        const idx = this.idx;
        this.skipSeparators();

        try {
            return this.done ? null : this._readToken(true, maxLen);
        } finally {
            this.idx = idx;
        }
    }

    consume(token) {
        this.idx = token.index + token.raw.length;
    }

    consumeStandalone(literal) {
        if (!this.str.startsWith(literal, this.idx)) {
            return false;
        }

        const next = this.idx + literal.length;

        if (next < this.str.length && !this.isSeparator(next)) {
            return false;
        }

        this.idx = next;
        return true;
    }

    peekBareWord(maxLen = Infinity, delimiters = null) {
        const start = this.idx;

        let end = start,
            attached = null;

        while (end < this.str.length) {
            attached = this._findPrefix(end, delimiters);

            if (attached !== null || this.isSeparator(end)) {
                break;
            }

            const char = this.str[end];

            if (end - start === maxLen || char === "\\" || this.quotes.includes(char)) {
                return null;
            }

            end++;
        }

        if (start === end) {
            return null;
        }

        return { spelling: this.str.slice(start, end), start, end, attached };
    }

    _findPrefix(idx, list) {
        return CommandTextLexer.findPrefix(this.str, idx, list);
    }

    _getSeparatorLength(idx) {
        return this._findPrefix(idx, this.separators)?.length ?? 0;
    }

    _isOpeningQuote(char, start, idx) {
        if (!this.quotes.includes(char)) {
            return false;
        }

        if (idx === start) {
            return true;
        }

        const prevChar = this.str[idx - 1];
        return prevChar === "=" || prevChar === ":";
    }

    _createToken(cooked, raw, start, quoted) {
        return new CommandToken(
            quoted ? "quoted" : "text",
            quoted ? new CommandQuotedValue(cooked, Util.first(raw)) : cooked,
            raw,
            start
        );
    }

    _readToken(strict, maxLen = Infinity) {
        const start = this.idx,
            end = start + maxLen;

        let cooked = "";

        let quote = null,
            outerOpen = false,
            quoted = false;

        while (!this.done) {
            if (quote === null && this.isSeparator()) {
                break;
            } else if (this.idx >= end) {
                return null;
            }

            const char = this.str[this.idx];

            if (quote === null) {
                quoted = false;
            }

            if (char === "\\") {
                const next = this.str[this.idx + 1];

                if (typeof next !== "undefined" && (quote === null || next === quote || next === "\\")) {
                    if (this.idx + 1 >= end) {
                        return null;
                    }

                    cooked += next;
                    this.idx += 2;

                    continue;
                }
            } else if (char === quote) {
                quote = null;
                quoted = outerOpen;
                outerOpen = false;
                this.idx++;

                continue;
            } else if (quote === null && this._isOpeningQuote(char, start, this.idx)) {
                outerOpen = this.idx === start;
                quote = char;
                this.idx++;

                continue;
            }

            cooked += char;
            this.idx++;
        }

        if (quote !== null && strict) {
            if (maxLen !== Infinity) {
                return null;
            }

            throw new ParserError("Unclosed quote", start);
        }

        const raw = this.str.slice(start, this.idx);
        return this._createToken(cooked, raw, start, quoted);
    }
}

export default CommandTextLexer;
