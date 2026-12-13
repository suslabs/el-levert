import BaseCommandReader from "./BaseCommandReader.js";
import CommandTextLexer from "../CommandTextLexer.js";

import CommandReaderKinds from "./CommandReaderKinds.js";

import Util from "../../../util/Util.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class PositionalCommandReader extends BaseCommandReader {
    static kind = CommandReaderKinds.positional;

    static split(str, options) {
        str = String(str ?? "");
        const { separators, nth, lowercase } = PositionalCommandReader._normalizeSplitConfig(options);

        if (Util.empty(separators)) {
            return PositionalCommandReader._formatSplitResult(str, "", lowercase);
        }

        const match = PositionalCommandReader._findSeparator(str, separators, nth);

        if (match === null) {
            return PositionalCommandReader._formatSplitResult(str, "", lowercase);
        }

        const first = str.slice(0, match.index),
            second = str.slice(match.index + match.length);

        return PositionalCommandReader._formatSplitResult(first, second, lowercase);
    }

    constructor(options = {}) {
        super(options);

        this.index = this.options.index ?? 0;
    }

    read(session) {
        const source = this.getTextSource(session),
            lexer = new CommandTextLexer(source.text, this.options.separator);

        if (Util.empty(lexer.separators)) {
            return this._createSuccess(undefined);
        }

        let token;

        for (let i = 0; i <= this.index; i++) {
            token = lexer.nextToken();

            if (token === null) {
                return this._createSuccess(undefined);
            }
        }

        lexer.skipSeparators();
        source.offset = Math.max(source.offset, lexer.idx);

        const input = this.index === 0 ? token.value : source.text.slice(token.index);
        return this._createSuccess(input);
    }

    static _normalizeSplitConfig(options) {
        options = ObjectUtil.guaranteeObject(options);

        return {
            separators: CommandTextLexer.normalizeSeparators(options.separator),
            nth: Number.isInteger(options.n) && options.n > 0 ? options.n : 1,
            lowercase: options.lowercase === true
        };
    }

    static _findSeparator(str, separators, nth) {
        let count = 0;

        for (let i = 0; i < str.length; i++) {
            for (const separator of separators) {
                if (!str.startsWith(separator, i)) {
                    continue;
                }

                count++;

                if (count === nth) {
                    return {
                        index: i,
                        length: separator.length
                    };
                }
            }
        }

        return null;
    }

    static _formatSplitResult(first, second, lowercase) {
        return [lowercase ? String(first).toLowerCase() : String(first), String(second)];
    }
}

export default PositionalCommandReader;
