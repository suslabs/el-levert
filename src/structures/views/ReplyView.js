import ContentComponent from "../components/ContentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";
import ReplyComponent from "../components/ReplyComponent.js";
import RawReplyComponent from "../components/RawReplyComponent.js";

import HandlerError from "../../errors/HandlerError.js";

class ReplyView {
    static withEmbed(content, embed) {
        return new ReplyView([new ContentComponent(content), new EmbedComponent(embed)]);
    }

    static compose(data, ...parts) {
        const body = data instanceof ReplyView ? data.parts : [new RawReplyComponent(data)];
        return new ReplyView([...body, ...parts]);
    }

    static clear(data, ...parts) {
        const clear = new RawReplyComponent({ content: "", embeds: [], attachments: [], components: [] }),
            view = ReplyView.compose(data, ...parts);

        return new ReplyView([clear, ...view.parts]);
    }

    constructor(parts = []) {
        if (!Array.isArray(parts) || !parts.every(part => part instanceof ReplyComponent)) {
            throw new HandlerError("A reply view must contain reply components");
        }

        this.parts = parts;
    }
}

export default ReplyView;
