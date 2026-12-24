import CommandTextLexer from "./CommandTextLexer.js";

import Util from "../../util/Util.js";

import CommandError from "../../errors/CommandError.js";

class CommandOptionParser {
    constructor(readers, leading = false, quotes) {
        this.leading = leading;
        this.quotes = quotes;

        this._readers = new Map();
        this._maxLen = CommandOptionParser._endMarker.length;

        for (const reader of readers) {
            if (Util.empty(reader.spellings)) {
                throw new CommandError(`Option "${reader.name ?? ""}" has no valid spellings`);
            }

            for (const spelling of reader.spellings) {
                if (
                    spelling === CommandOptionParser._endMarker ||
                    CommandOptionParser._invalidSpelling.test(spelling) ||
                    this._readers.has(spelling)
                ) {
                    throw new CommandError(`Invalid or conflicting command option spelling: "${spelling}"`);
                }

                this._readers.set(spelling, reader);
                this._maxLen = Math.max(this._maxLen, spelling.length);
            }
        }
    }

    scan(text) {
        const lexer = new CommandTextLexer(text, null, this.quotes);

        const peekBoundary = () => this._isBoundary(this._peekHead(lexer));

        const occurrences = new Map(),
            parts = [];

        let keptFrom = 0;

        lexer.skipSeparators();

        while (!lexer.done) {
            const head = this._peekHead(lexer);

            if (this._isEndMarker(head)) {
                parts.push(text.slice(keptFrom, head.start));
                keptFrom = head.end;

                break;
            }

            const reader = this._readers.get(head?.spelling);

            if (typeof reader === "undefined") {
                if (this.leading) {
                    break;
                }

                lexer.nextToken(false);
            } else {
                lexer.idx = head.end;
                const occurrence = reader.readOccurrence(lexer, head, peekBoundary);

                if (!occurrences.has(reader)) {
                    occurrences.set(reader, []);
                }

                occurrences.get(reader).push(occurrence);

                parts.push(text.slice(keptFrom, occurrence.start));
                keptFrom = lexer.idx;
            }

            lexer.skipSeparators();
        }

        if (keptFrom === 0) {
            return { text: text.trim(), occurrences };
        }

        parts.push(text.slice(keptFrom));
        return { text: parts.join("").trim(), occurrences };
    }

    static _endMarker = "--";
    static _assignments = ["=", ":"];
    static _invalidSpelling = /[\s=:'"\\]/;

    _peekHead(lexer) {
        return lexer.peekBareWord(this._maxLen, CommandOptionParser._assignments);
    }

    _isEndMarker(head) {
        return head?.spelling === CommandOptionParser._endMarker && head.attached === null;
    }

    _isBoundary(head) {
        return this._isEndMarker(head) || this._readers.has(head?.spelling);
    }
}

export default CommandOptionParser;
