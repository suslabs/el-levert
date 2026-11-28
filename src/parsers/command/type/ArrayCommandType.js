import BaseCommandType from "./BaseCommandType.js";

import CommandTypeNames from "./CommandTypeNames.js";

import ObjectUtil from "../../../util/ObjectUtil.js";

class ArrayCommandType extends BaseCommandType {
    static type = CommandTypeNames.array;

    coerce(input) {
        if (Array.isArray(input)) {
            return this._createSuccess(input);
        }

        const str = String(input).trim(),
            parsed = ObjectUtil.parseJson(str);

        if (!Array.isArray(parsed)) {
            return this._createInvalid("invalid_array", "Invalid JSON array", input);
        }

        return this._createSuccess(parsed);
    }
}

export default ArrayCommandType;
