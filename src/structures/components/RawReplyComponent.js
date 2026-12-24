import ReplyComponent from "./ReplyComponent.js";

import FormattedText from "../text/FormattedText.js";

import TypeTester from "../../util/TypeTester.js";

class RawReplyComponent extends ReplyComponent {
    constructor(data) {
        super();

        this.data = data;
    }

    render() {
        const data = this.data;

        if (data instanceof FormattedText || !TypeTester.isObject(data)) {
            return { content: data };
        }

        return data;
    }
}

export default RawReplyComponent;
