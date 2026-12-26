import CommandTextLexer from "../../../../parsers/command/CommandTextLexer.js";

import Util from "../../../Util.js";
import ObjectUtil from "../../../ObjectUtil.js";

import TagError from "../../../../errors/TagError.js";

const negativeNumberRegex = /^-\d+(?:\.\d+)?$/;

function tokenizeOperatorArgs(args, options) {
    if (!Util.nonemptyString(args)) {
        return [];
    }

    options = ObjectUtil.guaranteeObject(options);

    const preserveBackslashes = options.preserveBackslashes ?? false,
        lexer = new CommandTextLexer(args, [" ", "\t", "\r", "\n"]);

    try {
        return lexer.lex().map(token => {
            if (token.type === "quoted") {
                return token.value.value;
            }

            return preserveBackslashes ? token.raw : token.value;
        });
    } catch (err) {
        if (err.name !== "ParserError") {
            throw err;
        }

        throw new TagError("Invalid operator arguments", args);
    }
}

function parseFlags(args, allowedFlags = new Set(), options) {
    const tokens = tokenizeOperatorArgs(args, options),
        flags = new Set(),
        positionals = [];

    let stopFlags = false;

    for (const token of tokens) {
        if (stopFlags || !token.startsWith("-") || token === "-") {
            positionals.push(token);
            continue;
        }

        if (negativeNumberRegex.test(token) && !allowedFlags.has(token)) {
            positionals.push(token);
            continue;
        }

        if (token === "--") {
            stopFlags = true;
            continue;
        }

        if (token.startsWith("--")) {
            if (!allowedFlags.has(token)) {
                throw new TagError(`Unknown flag "${token}"`, token);
            }

            flags.add(token);
            continue;
        }

        for (const ch of token.slice(1)) {
            const flag = `-${ch}`;

            if (!allowedFlags.has(flag)) {
                throw new TagError(`Unknown flag "${flag}"`, flag);
            }

            flags.add(flag);
        }
    }

    return { flags, positionals };
}

export { tokenizeOperatorArgs, parseFlags };
