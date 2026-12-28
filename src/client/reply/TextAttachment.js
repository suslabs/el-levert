import Util from "../../util/Util.js";

class TextAttachment {
    constructor(text) {
        if (typeof text !== "string") {
            throw new TypeError("Text attachments require a string");
        }

        this.text = text;
        this.byteLength = Util.getByteLength(text);

        Object.freeze(this);
    }

    async *[Symbol.asyncIterator]() {
        yield this.text;
    }

    toString() {
        return this.text;
    }
}

export default TextAttachment;
