import CommandQuotedValue from "./CommandQuotedValue.js";
import CommandArgumentResult from "./CommandArgumentResult.js";
import CommandValidationIssue from "./CommandValidationIssue.js";

import CommandReaderKinds from "../reader/CommandReaderKinds.js";
import CommandTypeNames from "../type/CommandTypeNames.js";

import Util from "../../../util/Util.js";
import RegexUtil from "../../../util/misc/RegexUtil.js";

class CommandArgument {
    constructor(name, from, reader, type, valid, lowercase, typeName) {
        this.name = name;
        this.from = from;

        this.reader = reader;
        this.type = type;
        this.typeName = typeName;

        this.valid = valid;
        this.lowercase = lowercase;
    }

    parse(session) {
        const dependency = session.results.get(this.from);

        if (dependency?.valid === false) {
            return new CommandArgumentResult(this.name, undefined, undefined, false, [...dependency.issues]);
        }

        const read = this._readInput(session),
            input = this._normalizeInput(read.input);

        const issues = read.issues?.slice() ?? [];

        if (!read.valid && typeof input === "undefined") {
            return new CommandArgumentResult(this.name, input, undefined, false, issues);
        }

        const { value, valid: typeValid } = this._coerceInput(input, issues);

        const valid = read.valid && typeValid && this.validate(value, input, issues);
        return new CommandArgumentResult(this.name, input, value, valid, issues);
    }

    validate(value, input, issues) {
        const rules = this.valid;

        if (!rules) {
            return true;
        }

        const required = rules.required ?? false,
            allowEmpty = rules.allowEmpty ?? false;

        if (value == null) {
            if (required) {
                issues.push(new CommandValidationIssue("required", "Argument is required", { input }));
            }

            return !required;
        } else if (!allowEmpty && this._isEmptyValue(value)) {
            if (required) {
                issues.push(new CommandValidationIssue("empty", "Argument cannot be empty", { input, value }));
            }

            return !required;
        }

        const rangeValid = this._validateRange(issues, rules, value, input),
            lengthValid = this._validateLength(issues, rules, value, input),
            regexValid = this._validateRegex(issues, rules, value, input);

        return rangeValid && lengthValid && regexValid;
    }

    _readInput(session) {
        if (this.reader) {
            return this.reader.read(session);
        }

        return { input: session.getSourceValue(this.from), valid: true };
    }

    _normalizeInput(input) {
        if (!this.lowercase) {
            return input;
        }

        if (Array.isArray(input)) {
            return input.map(value => this._normalizeSingleInput(value));
        }

        return this._normalizeSingleInput(input);
    }

    _normalizeSingleInput(input) {
        if (typeof input === "string") {
            return input.toLowerCase();
        }

        if (input instanceof CommandQuotedValue) {
            return new CommandQuotedValue(input.value.toLowerCase(), input.quote);
        }

        return input;
    }

    _coerceInput(input, issues) {
        if (this.reader?.kind === CommandReaderKinds.list) {
            return this._coerceListInput(input, issues);
        }

        return this._coerceValue(input, issues);
    }

    _coerceValue(input, issues) {
        const result = this.type.coerce(input);

        if (result.issue !== null) {
            issues.push(result.issue);
        }

        return result;
    }

    _coerceListInput(input, issues) {
        if (!Array.isArray(input)) {
            return { value: [], valid: false };
        }

        const value = [];

        let valid = true;

        for (const item of input) {
            const result = this._coerceValue(item, issues);

            value.push(result.value);
            valid &&= result.valid;
        }

        return { value, valid };
    }

    _validateRange(issues, rules, value, input) {
        if (!this._isNumericType() || typeof value !== "number" || Number.isNaN(value)) {
            return true;
        }

        const minValid = typeof rules.min !== "number" || value >= rules.min,
            maxValid = typeof rules.max !== "number" || value <= rules.max;

        if (!minValid) {
            issues.push(new CommandValidationIssue("min", `Value must be at least ${rules.min}`, { input, value }));
        }

        if (!maxValid) {
            issues.push(new CommandValidationIssue("max", `Value must be at most ${rules.max}`, { input, value }));
        }

        return minValid && maxValid;
    }

    _validateLength(issues, rules, value, input) {
        if (!this._hasLength()) {
            return true;
        }

        const str = this._getLengthValue(value),
            minValid = typeof rules.minLength !== "number" || str.length >= rules.minLength,
            maxValid = typeof rules.maxLength !== "number" || str.length <= rules.maxLength;

        if (!minValid) {
            issues.push(
                new CommandValidationIssue("minLength", `Length must be at least ${rules.minLength}`, { input, value })
            );
        }

        if (!maxValid) {
            issues.push(
                new CommandValidationIssue("maxLength", `Length must be at most ${rules.maxLength}`, { input, value })
            );
        }

        return minValid && maxValid;
    }

    _validateRegex(issues, rules, value, input) {
        if (!this._hasLength() || !(rules.regex instanceof RegExp)) {
            return true;
        }

        if (RegexUtil.execFromStart(rules.regex, this._getLengthValue(value)) === null) {
            issues.push(new CommandValidationIssue("regex", "Value does not match required pattern", { input, value }));
            return false;
        }

        return true;
    }

    _getLengthValue(value) {
        return this.typeName === CommandTypeNames.script ? (value.body ?? "") : String(value);
    }

    _hasLength() {
        return this.typeName === CommandTypeNames.string || this.typeName === CommandTypeNames.script;
    }

    _isNumericType() {
        return this.typeName === CommandTypeNames.integer || this.typeName === CommandTypeNames.number;
    }

    _isEmptyValue(value) {
        if (typeof value === "string") {
            return Util.empty(value);
        } else if (this.typeName === CommandTypeNames.script) {
            return Util.empty(value.body);
        }

        return false;
    }
}

export default CommandArgument;
