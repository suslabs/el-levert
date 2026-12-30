import CommandArgumentStates from "./CommandArgumentStates.js";

class CommandArgumentResult {
    static pendingRead(name) {
        return new this(name, undefined, undefined, true, [], CommandArgumentStates.pendingRead);
    }

    static pendingCoerce(name, input, valid, issues = []) {
        return new this(name, input, undefined, valid, issues, CommandArgumentStates.pendingCoerce);
    }

    constructor(name, input, value, valid, issues = [], state = CommandArgumentStates.resolved) {
        this.name = name;
        this.input = input;
        this.value = value;

        this.valid = valid;
        this.issues = issues;
        this.state = state;
    }

    get pending() {
        return this.state !== CommandArgumentStates.resolved;
    }

    get resolved() {
        return this.state === CommandArgumentStates.resolved;
    }
}

export default CommandArgumentResult;
