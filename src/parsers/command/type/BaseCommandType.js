import CommandQuotedValue from "../structs/CommandQuotedValue.js";
import CommandValidationIssue from "../structs/CommandValidationIssue.js";

import CommandTypeNames from "./CommandTypeNames.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";

class BaseCommandType {
    static type = CommandTypeNames.any;
    static isAsync = false;

    constructor(options) {
        this.options = ObjectUtil.guaranteeObject(options);

        FunctionUtil.wrapMethods(this, "coerce");
    }

    get name() {
        return this.constructor.type;
    }

    get isAsync() {
        return this.constructor.isAsync;
    }

    get isNumeric() {
        return false;
    }

    get hasLength() {
        return false;
    }

    getLengthValue(value) {
        return String(value);
    }

    isEmptyValue(value) {
        if (typeof value === "string" || Array.isArray(value)) {
            return Util.empty(value);
        }

        return false;
    }

    coerce(input, session) {
        let value = input;

        if (typeof value === "string") {
            const trimmed = value.trim();

            if (
                (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
                (trimmed.startsWith("[") && trimmed.endsWith("]"))
            ) {
                value = ObjectUtil.parseJson(trimmed, value);
            }
        }

        return this._createSuccess(value);
    }

    _coerce(input, session) {
        if (input == null) {
            return this._createSuccess(input);
        }

        return this._childCoerce(this._unwrapInput(input), session, input);
    }

    _unwrapInput(input) {
        return input instanceof CommandQuotedValue ? input.value : input;
    }

    _createInvalid(code, message, input, value = null) {
        return {
            value,
            valid: false,
            issue: new CommandValidationIssue(code, message, { input, value })
        };
    }

    _createSuccess(value) {
        return {
            value,
            valid: true,
            issue: null
        };
    }
}

export default BaseCommandType;
