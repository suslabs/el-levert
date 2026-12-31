import { WebSocket } from "ws";

import Handler from "../Handler.js";
import UserTracker from "../discord/tracker/UserTracker.js";

import WebsocketCommandContext from "../../structures/command/context/WebsocketCommandContext.js";

import { getClient, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";

import CommandError from "../../errors/CommandError.js";

class WebsocketCommandHandler extends Handler {
    static $name = "websocketCommandHandler";

    constructor(enabled) {
        super(enabled, {
            minResponseTime: 0,
            globalTimeLimit: 0
        });

        this.clientTracker = new UserTracker(0);
    }

    async execute(packet, socket) {
        packet = WebsocketCommandHandler._normalizePacket(packet);

        const cmd = this._getCommand(packet);

        if (cmd === null) {
            this._reply(socket, packet, "error", `Command "${packet.op}" not found.`);
            return;
        }

        let context = null;

        try {
            context = this._createContext(cmd, packet, socket);
            await this._executeAndReply(cmd, context);
        } catch (err) {
            await this._handleExecutionError(err, packet, socket, context, cmd);
        }
    }

    contextReply(context, status, data) {
        return this._reply(
            context.socket,
            {
                id: context.id,
                op: context.commandName
            },
            status,
            data
        );
    }

    unload() {
        this.clientTracker.destroy();
    }

    static _getClientId(packet, socket) {
        return packet.clientId ?? socket.clientId ?? "unknown";
    }

    static _normalizePacket(packet) {
        packet ??= {};

        return {
            id: packet.id ?? null,
            op: packet.op,
            data: packet.data ?? {},
            clientId: packet.clientId
        };
    }

    _reply(socket, packet, status, data) {
        if (socket.readyState !== WebSocket.OPEN) {
            return;
        }

        const payload = JSON.stringify({ id: packet.id, op: packet.op, status, data });
        return socket.send(payload);
    }

    _getCommand(packet) {
        return getClient().websocketCommandManager.searchCommands(packet.op);
    }

    _createContext(cmd, packet, socket) {
        return new WebsocketCommandContext({
            command: cmd,
            commandName: packet.op,
            handler: this,
            args: packet.data,
            id: packet.id,
            clientId: WebsocketCommandHandler._getClientId(packet, socket),
            socket
        });
    }

    async _executeAndReply(cmd, context) {
        const executeMain = async () => {
            const data = await this._executeCommand(cmd, context);

            if (context.replied) {
                return;
            }

            await context.reply("success", data);
        };

        const onBusy = () => {
            const msg = `Another command is already in flight for client: ${context.clientId}`;
            return context.reply("error", msg);
        };

        await this.clientTracker.withUser(context.clientId, executeMain, onBusy);
    }

    async _executeCommand(cmd, context) {
        const timeout = cmd.disableTimeout ? -1 : this.globalTimeLimit,
            timeoutError = new CommandError(`Timed out executing command "${cmd.name}".`);

        try {
            return await Util.runWithTimeout(() => cmd.execute(context), timeoutError, timeout, {
                timeoutControls: ({ clearTimer }) => context.setDisableTimeoutHook(clearTimer)
            });
        } finally {
            context.setDisableTimeoutHook();
        }
    }

    async _handleExecutionError(err, packet, socket, context, cmd) {
        getLogger().error(
            `Encountered exception while executing websocket command "${cmd.name}":\n${Util.getErrorMessage(err)}`
        );

        if (context !== null) {
            await context.reply("error", err.message);
        } else {
            this._reply(socket, packet, "error", err.message);
        }
    }
}

export default WebsocketCommandHandler;
