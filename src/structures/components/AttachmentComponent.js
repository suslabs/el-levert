import ReplyComponent from "./ReplyComponent.js";

import ArrayUtil from "../../util/ArrayUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class AttachmentComponent extends ReplyComponent {
    static fromText(text, name, description) {
        return new AttachmentComponent(Buffer.from(text), name, description);
    }

    constructor(source, name, description) {
        super();

        if (source instanceof URL) {
            source = source.href;
        } else if (ArrayBuffer.isView(source) || source instanceof ArrayBuffer) {
            source = ArrayUtil.toBuffer(source);
        }

        const isLink = typeof source === "string" && /^https?:\/\//i.test(source) && URL.canParse(source);

        if (!Buffer.isBuffer(source) && !isLink) {
            throw new HandlerError("An attachment requires binary data or an HTTP link");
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
