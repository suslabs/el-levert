import ReplyComponent from "./ReplyComponent.js";

import TypeTester from "../../util/TypeTester.js";

class RawReplyComponent extends ReplyComponent {
    constructor(data) {
        super();
        this.data = data;
    }

    render() {
        return TypeTester.isObject(this.data) ? this.data : { content: this.data };
    }
}

export default RawReplyComponent;
