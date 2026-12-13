import BaseCommandContext from "./BaseCommandContext.js";

import Util from "../../../util/Util.js";
import TypeTester from "../../../util/TypeTester.js";

import CommandError from "../../../errors/CommandError.js";

class TextCommandContext extends BaseCommandContext {
    static defaultValues = {
        ...BaseCommandContext.defaultValues
    };

    static dataProps = [...BaseCommandContext.dataProps];

    constructor(data) {
        super(data);

        this._parsedSession = null;
    }

    parseArgs() {
        this._parsedSession ??= this.command.parser.parse(this);
        return this._parsedSession;
    }

    arg(...args) {
        const session = this.parseArgs();

        if (!session.syntaxValid) {
            const issue = Util.first(session.issues);
            throw new CommandError(issue?.message ?? "Invalid command syntax", issue);
        }

        let options = {},
            names = args;

        if (!Util.empty(args)) {
            const last = args[args.length - 1];

            if (TypeTester.isObject(last) && !Array.isArray(last)) {
                options = last;
                names = args.slice(0, -1);
            }
        }

        const validate = options.validate ?? false;

        if (Util.empty(names)) {
            return Object.fromEntries(
                Array.from(session.results, ([name, result]) => [name, this._getArgumentValue(result, validate)])
            );
        }

        const results = [];

        for (const name of names) {
            const result = session.results.get(name);

            if (typeof result === "undefined") {
                throw new CommandError(`Unknown argument name: ${name}`);
            }

            results.push(this._getArgumentValue(result, validate));
        }

        return Util.single(names) ? Util.first(results) : results;
    }

    _getArgumentValue(result, validate) {
        if (validate) {
            return result;
        } else if (!result.valid) {
            const issue = Util.first(result.issues),
                msg =
                    typeof issue === "undefined"
                        ? `Invalid argument: ${result.name}`
                        : `${result.name}: ${issue.message}`;

            throw new CommandError(msg, issue);
        }

        return result.value;
    }
}

export default TextCommandContext;
