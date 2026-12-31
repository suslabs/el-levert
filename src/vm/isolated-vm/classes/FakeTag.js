import Util from "../../../util/Util.js";

class FakeTag {
    constructor(tag, args) {
        this.tag = tag;
        this.args = typeof args === "string" ? args.trim() : args;

        const fixedTag = {};

        if (!Util.empty(this.args)) {
            fixedTag.args = this.args;
        }

        if (this.tag != null) {
            fixedTag.body = this.tag.body;
            fixedTag.name = this.tag.name;
            fixedTag.owner = this.tag.owner;
        }

        this.fixedTag = fixedTag;
    }
}

export default FakeTag;
