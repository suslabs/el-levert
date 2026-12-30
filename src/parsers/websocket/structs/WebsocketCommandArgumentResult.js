import CommandArgumentStates from "../../command/structs/CommandArgumentStates.js";

class WebsocketCommandArgumentResult {
    static pendingCoerce(name, input, value, valid, issues = []) {
        return new this(name, input, value, valid, issues, CommandArgumentStates.pendingCoerce);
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

export default WebsocketCommandArgumentResult;
