import MessageHandler from "./MessageHandler.js";
import UserTracker from "./tracker/UserTracker.js";
import CommandParser from "../../parsers/command/CommandParser.js";

import CommandOperation from "../../structures/command/CommandOperation.js";
import CommandContext from "../../structures/command/context/CommandContext.js";
import ReplyResult from "../../structures/command/ReplyResult.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import LoggerUtil from "../../util/LoggerUtil.js";
import Benchmark from "../../util/misc/Benchmark.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

import CommandError from "../../errors/CommandError.js";

class CommandHandler extends MessageHandler {
    static $name = "commandHandler";
    static priority = 1;

    constructor(enabled) {
        super(enabled, true);

        this.commandWaitTime = Util.normalizeLimit(getConfig().commandWaitTime);
        this.replyTimeout = getConfig().interactionTimeout;

        const userSweepInterval = this.globalTimeLimit === -1 ? 0 : 2 * this.globalTimeLimit;
        this.userTracker = new UserTracker(userSweepInterval, {
            autoStart: false,
            canExpire: reservation => !reservation.operation.timeoutDisabled
        });
    }

    async execute(msg, options) {
        options = ObjectUtil.guaranteeObject(options);

        const invocation = await this._resolveInvocation(msg);

        if (invocation === null) {
            return false;
        }

        return await this._executeInvocation(msg, invocation, options);
    }

    async resubmit(msg) {
        const invocation = await this._resolveInvocation(msg);

        const deleted = await this.delete(msg);
        return invocation === null ? deleted : await this._executeInvocation(msg, invocation, { isEdit: true });
    }

    runForUser(userId, cb, options) {
        options = ObjectUtil.guaranteeObject(options);

        const disableTimeout = options.disableTimeout ?? false,
            onBusy = options.onBusy;

        const operation = new CommandOperation(userId);

        if (disableTimeout) {
            operation.disableTimeout();
        }

        const reservation = {
            id: userId,
            operation,
            destroy: () => operation.finish()
        };

        let replyBusy = null;

        if (typeof onBusy === "function") {
            replyBusy = FunctionUtil.bindArgs(
                onBusy,
                fmt`${configEmoji("warn")} Please wait for the previous command to finish.`
            );
        }

        return this.userTracker.withUser(reservation, () => operation.run(cb), replyBusy);
    }

    load() {
        this.userTracker.start();
    }

    unload() {
        super.unload();
        this.userTracker.destroy();
    }

    static _logCommandUsage(msg, name, args) {
        const cmdArgs = Util.empty(args)
            ? "."
            : ` with args:${getClient().aiManager?.formatLog(args) ?? LoggerUtil.formatLog(args)}`;

        getLogger().info(
            `User ${DiscordUtil.formatUser(msg.author).render(false)} used command "${name}" in channel ${msg.channel.id} (${DiscordUtil.formatChannelName(msg.channel)})${cmdArgs}`
        );
    }

    static _logExecutionTime(elapsed) {
        getLogger().info(`Command execution took ${Util.formatNumber(elapsed)} ms.`);
    }

    static _logCommandOutput(cmd, out) {
        if (!getLogger().isDebugEnabled()) {
            return;
        }

        const redactText = getClient().aiManager?.redactLogText,
            output = DiscordUtil.formatMessageLog(out, undefined, undefined, { redactText });

        getLogger().debug(`Command "${cmd.name}" returned:${output}`);
    }

    async _executeInvocation(msg, invocation, options) {
        options = ObjectUtil.guaranteeObject(options);

        const command = invocation.command;

        const interactionContext = options.interactionContext ?? null,
            ephemeral = options.ephemeral ?? false;

        const executeMain = async operation => {
            const onRateLimit =
                interactionContext !== null ? warning => interactionContext.reply(warning, { ephemeral: true }) : null;

            if (await this.checkRateLimit(msg, onRateLimit)) {
                return false;
            }

            if (interactionContext !== null) {
                await interactionContext.deferReply({ ephemeral });
            } else {
                this._sendTyping(msg);
            }

            const context = await this._createContext(msg, invocation, options);
            await context.runOperation(operation, () => this._executeAndReply(command, context));

            return true;
        };

        return await this.runForUser(msg.author.id, executeMain, {
            disableTimeout: command.disableTimeout,
            onBusy: async warning => {
                if (interactionContext !== null) {
                    await interactionContext.reply(warning, { ephemeral: true });
                    return false;
                } else {
                    await this.reply(msg, warning);
                    return true;
                }
            }
        });
    }

    async _resolveInvocation(msg) {
        if (getClient().commandManager.isCommand(msg.content, msg)) {
            return this._resolveCommandInvocation(msg);
        } else {
            return await this._resolveReplyInvocation(msg);
        }
    }

    _resolveCommandInvocation(msg) {
        const [command, , , parsed] = getClient().commandManager.getCommand(msg.content, msg);

        if (command === null || parsed === null) {
            return null;
        }

        return {
            command,
            parsed,
            previousContext: null
        };
    }

    async _resolveReplyInvocation(msg) {
        const trigger = await this._fetchReplyTrigger(msg);

        if (trigger === null) {
            return null;
        }

        const replyMsg = await this._resolveReplyMsg(msg);

        if (this._isReplyExpired(replyMsg)) {
            return null;
        }

        const visited = new Set();

        if (msg.id != null) {
            visited.add(msg.id);
        }

        const previousContext = await this._restoreContext(trigger, visited);
        return this._createReplyInvocation(msg, previousContext, replyMsg);
    }

    async _fetchReplyTrigger(msg) {
        const triggerId = this.replyTracker.findTriggerId("reply", msg.reference?.messageId);
        return triggerId === null ? null : await getClient().fetchMessage(msg.channelId, triggerId);
    }

    async _restoreContext(msg, visited = new Set()) {
        if (msg.id != null) {
            if (visited.has(msg.id)) {
                return null;
            }

            visited.add(msg.id);
        }

        const invocation = getClient().commandManager.isCommand(msg.content, msg)
            ? this._resolveCommandInvocation(msg)
            : await this._restoreReplyInvocation(msg, visited);

        return invocation === null ? null : await this._createContext(msg, invocation);
    }

    async _restoreReplyInvocation(msg, visited) {
        const trigger = await this._fetchReplyTrigger(msg);

        if (trigger === null) {
            return null;
        }

        const previousContext = await this._restoreContext(trigger, visited);
        return this._createReplyInvocation(msg, previousContext);
    }

    _createReplyInvocation(msg, previousContext, replyMsg) {
        if (previousContext === null || !previousContext.command.continueOnReply) {
            return null;
        }

        const command = previousContext.command,
            parsed = CommandParser.parseInvocation(`${command.name} ${msg.content}`);

        return {
            command,
            parsed,
            previousContext,
            replyMsg
        };
    }

    async _createContext(msg, invocation, options) {
        options = ObjectUtil.guaranteeObject(options);

        const { command, parsed, previousContext } = invocation;

        let replyMsg = invocation.replyMsg;

        if (typeof replyMsg === "undefined") {
            replyMsg = await this._resolveReplyMsg(msg);
        }

        return new CommandContext({
            command,
            commandName: parsed.name,
            raw: parsed.raw,
            argsText: parsed.argsText,
            parseResult: parsed,
            message: msg,
            replyMsg,
            previousContext,
            handler: this,
            isEdit: options.isEdit,
            interactionContext: options.interactionContext,
            ephemeral: options.ephemeral
        });
    }

    _isReplyExpired(replyMsg) {
        if (replyMsg === null) {
            return true;
        }

        const timestamp = replyMsg.editedTimestamp ?? replyMsg.createdTimestamp;
        return Date.now() - timestamp > this.replyTimeout;
    }

    async _resolveReplyMsg(msg) {
        if (msg.referencedMessage != null) {
            return msg.referencedMessage;
        }

        const refId = msg.reference?.messageId;

        if (!Util.nonemptyString(refId)) {
            return null;
        }

        try {
            if (msg.channel != null && msg.channel.isTextBased()) {
                return await msg.channel.messages.fetch(refId);
            }

            const channelId = msg.channelId;

            if (Util.nonemptyString(channelId)) {
                return await getClient().fetchMessage(channelId, refId);
            }
        } catch {
            return null;
        }

        return null;
    }

    async _executeCommand(cmd, context) {
        CommandHandler._logCommandUsage(context.msg, cmd.name, context.argsText);

        let outRes = null,
            outErr = null;

        const timeout = fmt`Timed out executing command ${bold(cmd.name)}.`,
            timeoutError = new CommandError(timeout.render(false));

        const timer = context.isInteraction ? null : this._startProcessingTimer(context);

        Benchmark.startTiming("command_execute");

        try {
            outRes = await this._runCommandWithTimeout(cmd, context, timeoutError);
        } catch (err) {
            outErr = err;

            if (err === timeoutError) {
                context.operation.abort();
            }
        } finally {
            context.setDisableTimeoutHook();

            if (!context.isInteraction) {
                this._stopProcessingTimer(timer, context);
            }
        }

        const outInfo = {
            elapsed: Benchmark.stopTiming("command_execute", false),
            timeout: outErr === timeoutError ? timeout : null
        };

        CommandHandler._logExecutionTime(outInfo.elapsed);
        return [outRes, outErr, outInfo];
    }

    async _executeAndReply(cmd, context) {
        const [res, execErr, info] = await this._executeCommand(cmd, context);
        await this._addDelay(info.elapsed, true);

        if (execErr !== null) {
            if (info.timeout !== null) {
                await this._sendTimeoutReply(context, info.timeout);
                return;
            }

            const out = fmt`executing command ${bold(cmd.name)}`;

            await this.contextReplyWithError(context, execErr, "command", out);
            return;
        }

        if (context.replied) {
            return;
        }

        const { data, options } = ReplyResult.from(res);
        CommandHandler._logCommandOutput(cmd, data);
        await context.reply(data, options);
    }

    async _runCommandWithTimeout(cmd, context, timeoutError) {
        const timeout = cmd.disableTimeout ? -1 : this.globalTimeLimit;

        return await Util.runWithTimeout(() => cmd.execute(context), timeoutError, timeout, {
            timeoutControls: ({ clearTimer }) => context.setDisableTimeoutHook(clearTimer)
        });
    }

    _startProcessingTimer(context) {
        if (this.commandWaitTime === -1) {
            return null;
        }

        return setTimeout(
            () =>
                this._sendProcessingReply(context).catch(err =>
                    getLogger().error("Could not send processing reply:", err)
                ),
            this.commandWaitTime
        );
    }

    _stopProcessingTimer(timer, context) {
        if (timer !== null) {
            clearTimeout(timer);
        }

        if (this.getReply(context.msg) === null) {
            context.abortProcessing();
        }
    }

    async _sendProcessingReply(context) {
        return await context.sendProcessingReply(fmt`${configEmoji("waiting")} Processing command...`);
    }

    async _sendTimeoutReply(context, timeout) {
        return await context.sendTimeoutReply(fmt`${configEmoji("error")} ${timeout}`);
    }
}

export default CommandHandler;
