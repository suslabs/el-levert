import BaseCommandReader from "../BaseCommandReader.js";

import CommandValidationIssue from "../../structs/CommandValidationIssue.js";

import OptionSyntaxTypes from "./OptionSyntaxTypes.js";

import Util from "../../../../util/Util.js";
import ArrayUtil from "../../../../util/ArrayUtil.js";
import FunctionUtil from "../../../../util/misc/FunctionUtil.js";

import ParserError from "../../../../errors/ParserError.js";

class BaseOptionCommandReader extends BaseCommandReader {
    constructor(options) {
        super(options);

        FunctionUtil.requireFunction(
            this.readOccurrence,
            ParserError,
            "Child class must have a readOccurrence function"
        );

        this.name = this.options.name;
        this.spellings = this._compileSpellings();
    }

    read(session) {
        const matches = session.getOptionOccurrences(this.from, this);

        if (typeof matches === "undefined") {
            return this._createSuccess(undefined);
        }

        const input = Util.last(matches).input;

        let issues = [],
            valid = true;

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

    _compileSpellings() {
        const syntax = this.options.syntax ?? OptionSyntaxTypes.dashed,
            aliases = this.options.aliases ?? [],
            shorthand = this.options.shorthand ?? "";

        const names = ArrayUtil.compactStrings([this.name, ...aliases]);

        const spellings = new Set();

        let hasDashed = false,
            hasNamed = false;

        switch (syntax) {
            case OptionSyntaxTypes.dashed:
                hasDashed = true;
                break;
            case OptionSyntaxTypes.named:
                hasNamed = true;
                break;
            case OptionSyntaxTypes.both:
                hasDashed = true;
                hasNamed = true;

                break;
            default:
                throw new ParserError(`Unsupported option syntax: ${syntax}`);
        }

        if (hasDashed) {
            for (const name of names) {
                spellings.add(`--${name}`);
            }

            if (!Util.empty(shorthand)) {
                spellings.add(`-${shorthand}`);
            }
        }

        if (hasNamed) {
            for (const name of names) {
                spellings.add(name);
            }
        }

        return spellings;
    }
}

export default BaseOptionCommandReader;
