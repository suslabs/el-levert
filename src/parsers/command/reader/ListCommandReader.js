import BaseCommandReader from "./BaseCommandReader.js";
import CommandTextLexer from "../CommandTextLexer.js";

import CommandReaderKinds from "./CommandReaderKinds.js";

class ListCommandReader extends BaseCommandReader {
    static kind = CommandReaderKinds.list;

    read(session) {
        const source = this.getTextSource(session),
            lexer = new CommandTextLexer(source.text, this.options.separator);

        return this._createSuccess(lexer.lex().map(token => token.value));
    }
}

export default ListCommandReader;
