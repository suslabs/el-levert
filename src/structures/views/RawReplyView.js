import ReplyView from "./ReplyView.js";
import RawReplyComponent from "../components/RawReplyComponent.js";

class RawReplyView extends ReplyView {
    constructor(data) {
        super([new RawReplyComponent(data)]);
    }
}

export default RawReplyView;
