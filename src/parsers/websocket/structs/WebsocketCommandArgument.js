import WebsocketCommandArgumentResult from "./WebsocketCommandArgumentResult.js";
import WebsocketCommandValidationIssue from "./WebsocketCommandValidationIssue.js";

import WebsocketJsonTypes from "../WebsocketJsonTypes.js";
import CommandReaderKinds from "../../command/reader/CommandReaderKinds.js";
import CommandTypeNames from "../../command/type/CommandTypeNames.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class WebsocketCommandArgument {
    static getObjectSchema(args, additionalProperties = false) {
        const properties = Object.fromEntries(args.map(arg => [arg.name, arg.getJsonSchema()])),
            required = args.filter(arg => arg.isRequired()).map(arg => arg.name);

        return { properties, required, additionalProperties };
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        this.name = options.name;
        this.kind = options.kind;

        this.reader = options.reader;
        this.type = options.type;

        this.valid = options.valid;
        this.defaultValue = options.defaultValue;

        this.properties = options.properties;
        this.items = options.items;
        this.additionalProperties = options.additionalProperties;
    }

    get isAsync() {
        if (this.type.isAsync) {
            return true;
        } else if (this.type.name === CommandTypeNames.array && this.items) {
            return this.items.isAsync;
        } else if (this.kind === CommandReaderKinds.group && this.properties) {
            return this.properties.some(child => child.isAsync);
        } else {
            return false;
        }
    }

    createResult(rawData, coercedData, issues) {
        const rawValue = this.reader.read(rawData),
            value = this.reader.read(coercedData),
            argIssues = issues.filter(issue => this._matchesIssue(issue));

        const valid = Util.empty(argIssues);

        if (valid && this.isAsync && this._hasCoercibleValue(value)) {
            return WebsocketCommandArgumentResult.pendingCoerce(this.name, rawValue, value, true, argIssues);
        }

        return new WebsocketCommandArgumentResult(this.name, rawValue, value, valid, argIssues);
    }

    async resolvePending(session, result) {
        const issues = result.issues.slice(),
            path = `/${this._escapePath(this.name)}`;

        const resolved = await this._resolveValue(result.value, session, issues, path);
        return new WebsocketCommandArgumentResult(this.name, result.input, resolved.value, resolved.valid, issues);
    }

    getJsonSchema() {
        const schema = {};

        this._applyJsonType(schema);
        this._applyProperties(schema);
        this._applyItems(schema);
        this._applyEnumValues(schema);
        this._applyValidation(schema);
        this._applyDefault(schema);

        return schema;
    }

    isRequired() {
        return this.valid?.required ?? false;
    }

    _escapePath(name) {
        return name.replaceAll("~", "~0").replaceAll("/", "~1");
    }

    _matchesIssue(issue) {
        const path = issue.ref.instancePath,
            name = this._escapePath(this.name);

        return path === `/${name}` || path.startsWith(`/${name}/`);
    }

    _hasCoercibleValue(value) {
        if (value == null) {
            return false;
        }

        if (this.type.isAsync) {
            return true;
        } else if (this.type.name === CommandTypeNames.array && this.items?.isAsync) {
            return Array.isArray(value) && value.some(item => this.items._hasCoercibleValue(item));
        } else if (this.kind === CommandReaderKinds.group && this.properties) {
            return (
                TypeTester.isObject(value) &&
                this.properties.some(child => child.isAsync && child._hasCoercibleValue(value[child.name]))
            );
        } else {
            return false;
        }
    }

    async _resolveValue(value, session, issues, path) {
        if (value == null) {
            return { value, valid: true };
        }

        if (this.type.isAsync) {
            return await this._coerceAsyncValue(value, session, issues, path);
        } else if (this.type.name === CommandTypeNames.array && this.items?.isAsync && Array.isArray(value)) {
            return await this._resolveArrayValue(value, session, issues, path);
        } else if (this.kind === CommandReaderKinds.group && this.properties && TypeTester.isObject(value)) {
            return await this._resolveGroupValue(value, session, issues, path);
        } else {
            return { value, valid: true };
        }
    }

    async _coerceAsyncValue(value, session, issues, path) {
        const coerced = await this.type.coerce(value, session);

        if (!coerced.valid) {
            const code = coerced.issue?.code ?? "invalid",
                msg = coerced.issue?.message ?? `Invalid value for field "${this.name}"`;

            issues.push(new WebsocketCommandValidationIssue(code, msg, { instancePath: path }));

            return { value: coerced.value, valid: false };
        }

        return { value: coerced.value, valid: true };
    }

    async _resolveArrayValue(value, session, issues, path) {
        let out = [],
            valid = true;

        for (let i = 0; i < value.length; i++) {
            const res = await this.items._resolveValue(value[i], session, issues, `${path}/${i}`);

            out.push(res.value);
            valid &&= res.valid;
        }

        return { value: out, valid };
    }

    async _resolveGroupValue(value, session, issues, path) {
        const out = { ...value };

        let valid = true;

        for (const child of this.properties) {
            if (!child.isAsync || typeof out[child.name] === "undefined") {
                continue;
            }

            const childPath = `${path}/${child._escapePath(child.name)}`,
                res = await child._resolveValue(out[child.name], session, issues, childPath);

            out[child.name] = res.value;
            valid &&= res.valid;
        }

        return { value: out, valid };
    }

    _applyJsonType(schema) {
        const jsonType = WebsocketJsonTypes[this.type.name];

        if (typeof jsonType === "undefined") {
            return;
        }

        schema.type = this.isRequired() ? jsonType : [jsonType, "null"];
    }

    _applyProperties(schema) {
        if (this.kind !== CommandReaderKinds.group) {
            return;
        }

        Object.assign(schema, WebsocketCommandArgument.getObjectSchema(this.properties, this.additionalProperties));
    }

    _applyItems(schema) {
        if (this.type.name !== CommandTypeNames.array || !this.items) {
            return;
        }

        schema.items = this.items.getJsonSchema();
    }

    _applyEnumValues(schema) {
        if (this.type.name !== CommandTypeNames.enum) {
            return;
        }

        schema.enum = this.type.options.values;
    }

    _applyValidation(schema) {
        const rules = this.valid;

        if (!rules) {
            return;
        }

        this._applyRangeValidation(schema, rules);
        this._applyLengthValidation(schema, rules);
        this._applyRegexValidation(schema, rules);
        this._applyEmptyValidation(schema, rules);
    }

    _applyRangeValidation(schema, rules) {
        if (!this.type.isNumeric) {
            return;
        }

        if (typeof rules.min === "number") {
            schema.minimum = rules.min;
        }

        if (typeof rules.max === "number") {
            schema.maximum = rules.max;
        }
    }

    _applyLengthValidation(schema, rules) {
        if (!this.type.hasLength) {
            return;
        }

        if (typeof rules.minLength === "number") {
            schema.minLength = rules.minLength;
        }

        if (typeof rules.maxLength === "number") {
            schema.maxLength = rules.maxLength;
        }
    }

    _applyRegexValidation(schema, rules) {
        if (!this.type.hasLength || !(rules.regex instanceof RegExp)) {
            return;
        }

        schema.pattern = rules.regex.source;
    }

    _applyEmptyValidation(schema, rules) {
        if (rules.allowEmpty !== false) {
            return;
        }

        if (this.type.hasLength) {
            schema.minLength = Math.max(schema.minLength ?? 0, 1);
        } else if (this.type.name === CommandTypeNames.array) {
            schema.minItems = 1;
        }
    }

    _applyDefault(schema) {
        if (typeof this.defaultValue === "undefined") {
            return;
        }

        schema.default = this.defaultValue;
    }
}

export default WebsocketCommandArgument;
