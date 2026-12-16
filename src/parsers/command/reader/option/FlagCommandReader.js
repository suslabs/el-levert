import BaseOptionCommandReader from "./BaseOptionCommandReader.js";

import CommandValidationIssue from "../../structs/CommandValidationIssue.js";

import CommandReaderKinds from "../CommandReaderKinds.js";

class FlagCommandReader extends BaseOptionCommandReader {
    static kind = CommandReaderKinds.flag;

    readOccurrence(lexer, head) {
        const start = head.start;

        if (head.attached === null) {
            return { start, ...this._createSuccess("true") };
        }

        lexer.idx += head.attached.length;
        const value = lexer.done || lexer.isSeparator() ? "" : lexer.nextToken().value;

        const issue = new CommandValidationIssue(
            "unexpected_option_value",
            `Flag does not accept a value: ${this.name}`,
            {
                name: this.name,
                index: start,
                value
            }
        );

        return { start, ...this._createInvalid(undefined, [issue]) };
    }
}

export default FlagCommandReader;
