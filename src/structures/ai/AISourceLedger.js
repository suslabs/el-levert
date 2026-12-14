import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

class AISourceLedger {
    constructor() {
        this.sources = new Set();
    }

    record(sources) {
        for (const source of ArrayUtil.guaranteeArray(sources, null, true)) {
            if (Util.nonemptyString(source)) {
                this.sources.add(source);
            }
        }
    }

    has(source) {
        return this.sources.has(source);
    }

    toArray() {
        return Array.from(this.sources);
    }
}

export default AISourceLedger;
