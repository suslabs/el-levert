import ObjectUtil from "../../../util/ObjectUtil.js";
import FunctionUtil from "../../../util/misc/FunctionUtil.js";

import ParserError from "../../../errors/ParserError.js";

class BaseWebsocketReader {
    constructor(options = {}) {
        this.options = ObjectUtil.guaranteeObject(options);

        FunctionUtil.requireFunction(this.read, ParserError, "Child class must have a read function");
        FunctionUtil.wrapMethods(this, "read");
    }

    _read(...args) {
        return this._childRead.apply(this, args);
    }
}

export default BaseWebsocketReader;
