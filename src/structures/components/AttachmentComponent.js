import ReplyComponent from "./ReplyComponent.js";
import DiscordUpload from "../../client/reply/DiscordUpload.js";

import HandlerError from "../../errors/HandlerError.js";

class AttachmentComponent extends ReplyComponent {
    static fromText(text, name, description) {
        const source = DiscordUpload.resolveData(text);
        return new AttachmentComponent(source, name, description);
    }

    constructor(source, name, description) {
        super();

        source = DiscordUpload.resolveSource(source);

        const isLink = DiscordUpload.isLink(source) && URL.canParse(source);

        if (!DiscordUpload.isReady(source) && !isLink) {
            throw new HandlerError("An attachment requires text, binary data or an HTTP link");
        }

        this.source = source;
        this.name = name;
        this.description = description;
    }

    render() {
        return { files: [{ attachment: this.source, name: this.name, description: this.description }] };
    }
}

export default AttachmentComponent;
