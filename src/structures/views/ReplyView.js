import ReplyComponent from "../components/ReplyComponent.js";
import RawReplyComponent from "../components/RawReplyComponent.js";

import HandlerError from "../../errors/HandlerError.js";

class ReplyView {
    static compose(data, ...parts) {
        const body = data instanceof ReplyView ? data.parts : [new RawReplyComponent(data)];
        return new ReplyView([...body, ...parts]);
    }

    constructor(parts = []) {
        if (!Array.isArray(parts) || !parts.every(part => part instanceof ReplyComponent)) {
            throw new HandlerError("A reply view must contain reply components");
        }

        this.parts = parts;
    }
}

export default ReplyView;
