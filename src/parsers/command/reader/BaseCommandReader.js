import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

import ParserError from "../../../errors/ParserError.js";

class BaseCommandReader {
    constructor(options = {}) {
        this.options = ObjectUtil.guaranteeObject(options);
        this.from = this.options.from ?? "args";
        this.kind = this.constructor.kind ?? this.options.kind ?? null;

        if (typeof this.read !== "function") {
            throw new ParserError("Child class must have a read function");
        }

        this._childRead = this.read;
        this.read = this._read.bind(this);
    }

    getTextSource(session) {
        return session.getTextSource(this.from);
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
