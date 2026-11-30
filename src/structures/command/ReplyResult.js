import ObjectUtil from "../../util/ObjectUtil.js";

class ReplyResult {
    static from(data) {
        return data instanceof ReplyResult ? data : new ReplyResult(data);
    }

    constructor(data, options) {
        this.data = data;
        this.options = ObjectUtil.guaranteeObject(options);
    }
}

export default ReplyResult;
