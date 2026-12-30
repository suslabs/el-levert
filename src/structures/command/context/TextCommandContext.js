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

    resolveArgs() {
        return this.command.parser.resolve(this.parseArgs());
    }

    arg(...args) {
        const session = this.parseArgs();
        this._assertSyntax(session);

        let options = {},
            names = args;

        if (!Util.empty(args)) {
            const last = Util.last(args);

            if (TypeTester.isObject(last) && !Array.isArray(last)) {
                options = last;
                names = args.slice(0, -1);
            }
        }

        const validate = options.validate ?? false;

        if (Util.empty(names)) {
            if (session.hasPending) {
                return this.command.parser.resolve(session).then(() => this._readAllArgs(session, validate));
            }

            return this._readAllArgs(session, validate);
        }

        let hasPending = false;

        for (const name of names) {
            const result = session.results.get(name);

            if (typeof result === "undefined") {
                throw new CommandError(`Unknown argument name: ${name}`);
            }

            if (result.pending) {
                hasPending = true;
            }
        }

        if (hasPending) {
            return this.command.parser.resolve(session).then(() => this._readNamedArgs(session, names, validate));
        }

        return this._readNamedArgs(session, names, validate);
    }

    _assertSyntax(session) {
        if (!session.syntaxValid) {
            const issue = Util.first(session.issues);
            throw new CommandError(issue?.message ?? "Invalid command syntax", issue);
        }
    }

    _readAllArgs(session, validate) {
        this._assertSyntax(session);

        return Object.fromEntries(
            Array.from(session.results, ([name, result]) => [name, this._getArgumentValue(result, validate)])
        );
    }

    _readNamedArgs(session, names, validate) {
        this._assertSyntax(session);

        const results = [];

        for (const name of names) {
            const result = session.results.get(name);
            results.push(this._getArgumentValue(result, validate));
        }

        return Util.single(names) ? Util.first(results) : results;
    }

    _getArgumentValue(result, validate) {
        if (validate) {
            return result;
        }

        if (!result.valid) {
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
