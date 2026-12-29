import CustomError from "./CustomError.js";

import Util from "../util/Util.js";
import TypeTester from "../util/TypeTester.js";

class DatabaseError extends CustomError {
    constructor(obj, ...args) {
        const isObj = TypeTester.isObject(obj),
            message = isObj ? obj.message : obj;

        if (obj instanceof Error && Util.empty(args)) {
            args.push({ cause: obj });
        }

        super(message, ...args);

        if (isObj) {
            this.code = obj.code;
            this.errno = obj.errno;
        }
    }
}

export default DatabaseError;
