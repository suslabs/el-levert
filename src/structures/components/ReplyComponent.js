import FunctionUtil from "../../util/misc/FunctionUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class ReplyComponent {
    constructor() {
        FunctionUtil.requireFunction(this.render, HandlerError, "A reply component must render a payload");
    }
}

export default ReplyComponent;
