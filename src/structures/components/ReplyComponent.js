import HandlerError from "../../errors/HandlerError.js";

class ReplyComponent {
    constructor() {
        if (typeof this.render !== "function") {
            throw new HandlerError("A reply component must render a payload");
        }
    }
}

export default ReplyComponent;
