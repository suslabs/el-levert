import BaseCommandReader from "./BaseCommandReader.js";

import CommandReaderKinds from "./CommandReaderKinds.js";

class RestCommandReader extends BaseCommandReader {
    static kind = CommandReaderKinds.rest;

    read(session) {
        const source = this.getTextSource(session),
            input = source.text.slice(source.offset).trim();

        source.offset = source.text.length;
        return this._createSuccess(input);
    }
}

export default RestCommandReader;
