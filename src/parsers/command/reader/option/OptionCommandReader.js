import BaseOptionCommandReader from "./BaseOptionCommandReader.js";

import CommandValidationIssue from "../../structs/CommandValidationIssue.js";

import CommandReaderKinds from "../CommandReaderKinds.js";
import CommandTypeNames from "../../type/CommandTypeNames.js";
import BoolStrings from "../../../../util/BoolStrings.js";

class OptionCommandReader extends BaseOptionCommandReader {
    static kind = CommandReaderKinds.option;

    constructor(options) {
        super(options);

        this.isBoolean = this.options.type === CommandTypeNames.boolean;
    }

    readOccurrence(lexer, head, peekBoundary) {
        const start = head.start,
            input = this._readValue(lexer, head, peekBoundary);

        if (typeof input === "undefined") {
            const issue = new CommandValidationIssue("missing_option_value", `Option requires a value: ${this.name}`, {
                name: this.name,
                index: start
            });

            return { start, ...this._createInvalid(input, [issue]) };
        }

        return { start, ...this._createSuccess(input) };
    }

    static _maxBoolLen =
        2 *
            Math.max(
                ...Array.from(BoolStrings.truthy, value => value.length),
                ...Array.from(BoolStrings.falsy, value => value.length)
            ) +
        2;

    _readBoolean(lexer, end, peekBoundary) {
        if (!lexer.done && !peekBoundary()) {
            const token = lexer.peekToken(OptionCommandReader._maxBoolLen);

            if (token !== null) {
                const str = String(token.value).toLowerCase();

                if (BoolStrings.truthy.has(str) || BoolStrings.falsy.has(str)) {
                    lexer.consume(token);
                    return token.value;
                }
            }
        }

        lexer.idx = end;
        return "true";
    }

    _readValue(lexer, head, peekBoundary) {
        if (head.attached !== null) {
            lexer.idx += head.attached.length;
            return lexer.done || lexer.isSeparator() ? "" : lexer.nextToken().value;
        }

        let end = lexer.idx;
        lexer.skipSeparators();

        const assigned = lexer.consumeStandalone("=");

        if (assigned) {
            end = lexer.idx;
            lexer.skipSeparators();
        }

        if (this.isBoolean && !assigned) {
            return this._readBoolean(lexer, end, peekBoundary);
        } else if (lexer.done || peekBoundary()) {
            lexer.idx = end;
            return undefined;
        }

        return lexer.nextToken().value;
    }
}

export default OptionCommandReader;
