import BaseCommand from "./BaseCommand.js";

import WebsocketCommandContext from "./context/WebsocketCommandContext.js";
import WebsocketCommandInfo from "./info/WebsocketCommandInfo.js";

import WebsocketCommandParser from "../../parsers/websocket/WebsocketCommandParser.js";

import Util from "../../util/Util.js";

import CommandError from "../../errors/CommandError.js";

class WebsocketCommand extends BaseCommand {
    static infoClass = WebsocketCommandInfo;
    static contextClass = WebsocketCommandContext;

    static {
        this._registerInfoGetters();
    }

    constructor(info) {
        super(info);

        this.argumentsParser = new WebsocketCommandParser(this.arguments, false);
        this.responseParser = new WebsocketCommandParser(this.response, true);
    }

    parseArguments(data, context) {
        return this.parseArgumentsSession(data, context).getValues();
    }

    parseArgumentsSession(data, context) {
        return this._parseSession(this.argumentsParser, data, context);
    }

    resolveArguments(session) {
        return this._resolveSession(this.argumentsParser, session);
    }

    parseResponse(data, context) {
        const session = this._parseSession(this.responseParser, data, context);
        return this._resolveSession(this.responseParser, session);
    }

    async execute(context) {
        context = this.createContext(context);

        const data = await super.execute(context);
        return await this.parseResponse(data ?? {}, context);
    }

    _assertValid(session) {
        if (!session.valid) {
            throw new CommandError(Util.first(session.issues).message);
        }
    }

    _parseSession(parser, data, context) {
        const session = parser.parse(data ?? {}, context);
        this._assertValid(session);

        return session;
    }

    _resolveSession(parser, session) {
        return Util.maybeAsyncThen(
            () => parser.resolve(session),
            resolved => {
                this._assertValid(resolved);
                return resolved.getValues();
            }
        );
    }
}

export default WebsocketCommand;
