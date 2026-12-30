import BaseCommandContext from "./BaseCommandContext.js";

import Util from "../../../util/Util.js";

class WebsocketCommandContext extends BaseCommandContext {
    static defaultValues = {
        ...BaseCommandContext.defaultValues,
        handler: null,
        socket: null,
        id: null,
        clientId: null,
        args: null
    };

    static dataProps = [...BaseCommandContext.dataProps, "handler", "socket", "id", "clientId", "args"];

    constructor(data) {
        super(data);

        this._parsedSession = this.command.parseArgumentsSession(this.args, this);
        this.args = this._parsedSession.getValues();
    }

    parseArgs() {
        return this._parsedSession;
    }

    resolveArgs() {
        if (!this._parsedSession.hasPending && this._parsedSession.valid) {
            return this.args;
        }

        return Util.maybeAsyncThen(
            () => this.command.resolveArguments(this._parsedSession),
            values => {
                this.args = values;
                return this.args;
            }
        );
    }

    async reply(status, data) {
        this.markReplied();
        return await this.handler.contextReply(this, status, data);
    }

    async send(status, data) {
        return await this.reply(status, data);
    }
}

export default WebsocketCommandContext;
