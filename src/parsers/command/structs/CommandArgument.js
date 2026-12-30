import CommandQuotedValue from "./CommandQuotedValue.js";
import CommandArgumentResult from "./CommandArgumentResult.js";
import CommandValidationIssue from "./CommandValidationIssue.js";

import CommandArgumentStates from "./CommandArgumentStates.js";
import CommandReaderKinds from "../reader/CommandReaderKinds.js";

import TypeTester from "../../../util/TypeTester.js";
import RegexUtil from "../../../util/misc/RegexUtil.js";

import CommandError from "../../../errors/CommandError.js";

class CommandArgument {
    constructor(name, from, reader, type, valid, lowercase) {
        this.name = name;
        this.from = from;

        this.reader = reader;
        this.type = type;

        this.valid = valid;
        this.lowercase = lowercase;
    }

    get isAsync() {
        return this.type.isAsync;
    }

    hasPendingDependency(session) {
        if (session.isPending(this.from)) {
            return true;
        }

        return this.reader?.getDependencies().some(name => session.isPending(name)) ?? false;
    }

    parseSync(session) {
        const read = this._readAndCheck(session);

        if (read.settled !== null) {
            return read.settled;
        }

        if (this.isAsync && this._hasCoercibleInput(read.input)) {
            return CommandArgumentResult.pendingCoerce(this.name, read.input, read.valid, read.issues);
        }

        return this._finish(session, read.input, read.valid, read.issues);
    }

    parse(session) {
        const read = this._readAndCheck(session);

        if (read.settled !== null) {
            return read.settled;
        }

        return this._finish(session, read.input, read.valid, read.issues);
    }

    resolvePending(session, result) {
        if (result.state === CommandArgumentStates.pendingRead) {
            return this.parse(session);
        }

        return this._finish(session, result.input, result.valid, result.issues.slice());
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
        } else if (!allowEmpty && this.type.isEmptyValue(value)) {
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

    _readAndCheck(session) {
        const dependency = session.results.get(this.from);

        if (dependency?.valid === false) {
            return {
                settled: new CommandArgumentResult(this.name, undefined, undefined, false, [...dependency.issues])
            };
        }

        const read = this._readInput(session),
            input = this._normalizeInput(read.input);

        const issues = read.issues?.slice() ?? [];

        if (!read.valid && typeof input === "undefined") {
            return {
                settled: new CommandArgumentResult(this.name, input, undefined, false, issues)
            };
        }

        return {
            settled: null,
            input,
            valid: read.valid,
            issues
        };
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
        } else if (input instanceof CommandQuotedValue) {
            return new CommandQuotedValue(input.value.toLowerCase(), input.quote);
        } else {
            return input;
        }
    }

    _hasCoercibleInput(input) {
        if (this.reader?.kind === CommandReaderKinds.list) {
            return Array.isArray(input) && input.some(item => item != null);
        }

        return input != null;
    }

    _finish(session, input, readValid, issues) {
        const coerced = this._coerceInput(input, issues, session);

        if (TypeTester.isPromise(coerced)) {
            return coerced.then(resolved => this._createResult(input, readValid, resolved, issues));
        }

        return this._createResult(input, readValid, coerced, issues);
    }

    _createResult(input, readValid, coerced, issues) {
        const { value, valid: typeValid } = coerced,
            valid = readValid && typeValid && this.validate(value, input, issues);

        return new CommandArgumentResult(this.name, input, value, valid, issues);
    }

    _coerceInput(input, issues, session) {
        if (this.reader?.kind === CommandReaderKinds.list) {
            return this._coerceListInput(input, issues, session);
        }

        return this._coerceValue(input, issues, session);
    }

    _coerceValue(input, issues, session) {
        const result = this.type.coerce(input, session);

        if (TypeTester.isPromise(result)) {
            if (!this.isAsync) {
                throw new CommandError(
                    `Argument "${this.name}" returned a Promise from a sync type; declare static isAsync = true or override isAsync`
                );
            }

            return result.then(resolved => this._recordCoercionIssue(resolved, issues));
        }

        return this._recordCoercionIssue(result, issues);
    }

    _recordCoercionIssue(result, issues) {
        if (result.issue !== null) {
            issues.push(result.issue);
        }

        return result;
    }

    _coerceListInput(input, issues, session) {
        let value = [],
            valid = true;

        for (let i = 0; i < input.length; i++) {
            const result = this._coerceValue(input[i], issues, session);

            if (TypeTester.isPromise(result)) {
                return this._coerceListInputAsync(input, issues, session, value, valid, result, i + 1);
            }

            value.push(result.value);
            valid &&= result.valid;
        }

        return { value, valid };
    }

    async _coerceListInputAsync(input, issues, session, value, valid, firstPromise, startIdx) {
        const first = await firstPromise;

        value.push(first.value);
        valid &&= first.valid;

        for (let i = startIdx; i < input.length; i++) {
            const result = await this._coerceValue(input[i], issues, session);

            value.push(result.value);
            valid &&= result.valid;
        }

        return { value, valid };
    }

    _validateRange(issues, rules, value, input) {
        if (!this.type.isNumeric || typeof value !== "number" || Number.isNaN(value)) {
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
        if (!this.type.hasLength) {
            return true;
        }

        const str = this.type.getLengthValue(value),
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
        if (!this.type.hasLength || !(rules.regex instanceof RegExp)) {
            return true;
        }

        if (RegexUtil.execFromStart(rules.regex, this.type.getLengthValue(value)) === null) {
            issues.push(new CommandValidationIssue("regex", "Value does not match required pattern", { input, value }));
            return false;
        }

        return true;
    }
}

export default CommandArgument;
