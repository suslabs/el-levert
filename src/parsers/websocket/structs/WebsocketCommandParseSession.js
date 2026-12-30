import Util from "../../../util/Util.js";

class WebsocketCommandParseSession {
    constructor(context) {
        this.context = context;

        this.results = new Map();
        this.issues = [];
    }

    get valid() {
        if (!Util.empty(this.issues)) {
            return false;
        }

        for (const result of this.results.values()) {
            if (!result.valid) {
                return false;
            }
        }

        return true;
    }

    get hasPending() {
        for (const result of this.results.values()) {
            if (result.pending) {
                return true;
            }
        }

        return false;
    }

    isPending(name) {
        return this.results.get(name)?.pending === true;
    }

    addIssue(issue) {
        this.issues.push(issue);
    }

    addResult(result) {
        this.results.set(result.name, result);
    }

    getValues() {
        const values = {};

        for (const [name, result] of this.results) {
            values[name] = result.value;
        }

        return values;
    }
}

export default WebsocketCommandParseSession;
