import BaseCommandReader from "./BaseCommandReader.js";

import CommandValidationIssue from "../structs/CommandValidationIssue.js";

import CommandReaderKinds from "./CommandReaderKinds.js";
import OptionSyntaxTypes from "./OptionSyntaxTypes.js";
import CommandTypeNames from "../type/CommandTypeNames.js";
import BoolStrings from "../../../util/BoolStrings.js";

import Util from "../../../util/Util.js";

import ParserError from "../../../errors/ParserError.js";

class OptionCommandReader extends BaseCommandReader {
    static kind = CommandReaderKinds.option;

    constructor(options) {
        super(options);

        this.name = this.options.name;
        this.isBoolean = this.options.type === CommandTypeNames.boolean;
        this.spellings = this._compileSpellings();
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

    read(session) {
        const matches = session.getOptionOccurrences(this.from, this);

        if (typeof matches === "undefined") {
            return this._createSuccess(undefined);
        }

        const input = Util.last(matches).input;

        const issues = [];

        let valid = true;

        for (const [i, match] of matches.entries()) {
            valid &&= match.valid;

            if (match.issues) {
                issues.push(...match.issues);
            }

            if (i > 0) {
                valid = false;
                issues.push(
                    new CommandValidationIssue("duplicate_option", `Duplicate option: ${this.name}`, {
                        name: this.name,
                        index: match.start
                    })
                );
            }
        }

        return valid ? this._createSuccess(input) : this._createInvalid(input, issues);
    }

    static _maxBoolLen =
        2 *
            Math.max(
                ...Array.from(BoolStrings.truthy, value => value.length),
                ...Array.from(BoolStrings.falsy, value => value.length)
            ) +
        2;

    _compileSpellings() {
        const syntax = this.options.syntax ?? OptionSyntaxTypes.dashed,
            aliases = this.options.aliases ?? [],
            shorthand = this.options.shorthand ?? "";

        const names = [this.name, ...aliases].filter(Util.nonemptyString),
            spellings = new Set();

        const addDashed = () => {
            for (const name of names) {
                spellings.add(`--${name}`);
            }

            if (!Util.empty(shorthand)) {
                spellings.add(`-${shorthand}`);
            }
        };

        const addNamed = () => {
            for (const name of names) {
                spellings.add(name);
            }
        };

        switch (syntax) {
            case OptionSyntaxTypes.dashed:
                addDashed();
                break;
            case OptionSyntaxTypes.named:
                addNamed();
                break;
            case OptionSyntaxTypes.both:
                addDashed();
                addNamed();
                break;
            default:
                throw new ParserError(`Unsupported option syntax: ${syntax}`);
        }

        return spellings;
    }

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
