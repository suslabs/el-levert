import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";

import ParserError from "../../../errors/ParserError.js";

class BaseCommandReader {
    constructor(options) {
        this.options = ObjectUtil.guaranteeObject(options);
        this.from = this.options.from ?? "args";
        this.kind = this.constructor.kind ?? this.options.kind ?? null;

        FunctionUtil.requireFunction(this.read, ParserError, "Child class must have a read function");
        FunctionUtil.wrapMethods(this, "read");
    }

    getTextSource(session) {
        return session.getTextSource(this.from);
    }

    getDependencies() {
        return [];
    }

    _read(...args) {
        return this._childRead.apply(this, args);
    }

    _createSuccess(input) {
        return { input, valid: true };
    }

    _createInvalid(input, issues) {
        const result = { input, valid: false };

        if (!Util.empty(issues)) {
            result.issues = [...issues];
        }

        return result;
    }
}

export default BaseCommandReader;
