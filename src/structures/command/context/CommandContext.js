import TextCommandContext from "./TextCommandContext.js";
import InteractionCommandMessage from "../../interaction/InteractionCommandMessage.js";
import MessageHandler from "../../../handlers/discord/MessageHandler.js";

import { getLogger } from "../../../LevertClient.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

class CommandContext extends TextCommandContext {
    static defaultValues = {
        ...TextCommandContext.defaultValues,
        handler: null,
        message: null,
        author: null,
        channel: null,
        perm: null,
        replyMsg: null,
        isEdit: false,
        ephemeral: false,
        processingReplySent: false,
        interactionContext: null,
        previousContext: null
    };

    static dataProps = [
        ...TextCommandContext.dataProps,
        "handler",
        "message",
        "author",
        "channel",
        "perm",
        "replyMsg",
        "isEdit",
        "ephemeral",
        "processingReplySent",
        "interactionContext",
        "previousContext"
    ];

    constructor(data) {
        super(data);

        this.author ??= this.message?.author;
        this.channel ??= this.message?.channel;

        this._processingAborter = this.data._processingAborter ?? new AbortController();
        this._processingReplyLanded = false;

        Object.defineProperty(this, "_operationStack", { value: null, writable: true, enumerable: false });
    }

    get msg() {
        return this.message;
    }

    get interaction() {
        return this.interactionContext?.interaction ?? null;
    }

    get isInteraction() {
        return this.interactionContext !== null;
    }

    get processingReplyLanded() {
        return this._processingReplyLanded;
    }

    get guildId() {
        return this.message?.guildId ?? this.channel?.guildId ?? this.interaction?.guildId ?? null;
    }

    get guild() {
        return this.message?.guild ?? this.channel?.guild ?? this.interaction?.guild ?? null;
    }

    get member() {
        return this.message?.member ?? this.interaction?.member ?? null;
    }

    get createdTimestamp() {
        return this.message?.createdTimestamp ?? this.interaction?.createdTimestamp ?? null;
    }

    get processingSignal() {
        return this._processingAborter.signal;
    }

    get processingAborted() {
        return this._processingAborter.signal.aborted;
    }

    get operation() {
        const stack = this._operationStack;
        return stack === null ? null : (Util.last(stack)?.operation ?? null);
    }

    runOperation(operation, cb) {
        const stack = this._getOperationStack(),
            scope = { operation };

        stack.push(scope);

        return Util.maybeAsyncFinally(cb, () => {
            ArrayUtil.removeItem(stack, scope);
        });
    }

    runInteractionCommand(action) {
        return this.interactionContext.handler.runCommand(this, action);
    }

    runInteractionIndependent(action) {
        return this.interactionContext.handler.runIndependent(this, action);
    }

    runInteractionOperation(action) {
        return this.interactionContext.handler.runOperation(this, action);
    }

    runInteractionCancellation(action) {
        return this.interactionContext.handler.runCancellation(this, action);
    }

    clone(context, overrides) {
        overrides = ObjectUtil.guaranteeObject(overrides);

        context.replyMsg = overrides.replyMsg ?? this.replyMsg;
        context.isEdit = overrides.isEdit ?? this.isEdit;
        context.ephemeral = overrides.ephemeral ?? this.ephemeral;
        context.processingReplySent = overrides.processingReplySent ?? this.processingReplySent;
        context._processingAborter = overrides._processingAborter ?? this._processingAborter;
        context.interactionContext = overrides.interactionContext ?? this.interactionContext;

        if (context.interactionContext === this.interactionContext) {
            context._operationStack = this._getOperationStack();
        }

        return context;
    }

    getReply() {
        return this.handler?.getReply(this.msg) ?? null;
    }

    disableTimeout() {
        this.operation?.disableTimeout();
        return super.disableTimeout();
    }

    abortProcessing() {
        this._processingAborter.abort();
        return this;
    }

    async sendProcessingReply(data) {
        if (this.replied || this.processingReplySent || this.processingAborted) {
            return null;
        }

        this.processingReplySent = true;

        const reply = await this.handler?.reply(this.msg, data, {
            signal: this.processingSignal,
            deleteOnAbort: true
        });

        if (reply != null && !this.processingAborted) {
            this._processingReplyLanded = true;
            return reply;
        }

        return null;
    }

    async sendTimeoutReply(data) {
        if (this.replied) {
            return await this.edit(data);
        } else {
            return await this.reply(data);
        }
    }

    async reply(data, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (this.ephemeral && options.ephemeral == null) {
            options = { ...options, ephemeral: true };
        }

        if (this.processingReplySent && !this._processingReplyLanded) {
            this.abortProcessing();
            this.processingReplySent = false;
        }

        this.markReplied();

        if (this.isInteraction) {
            const track =
                !options.ephemeral &&
                this.msg !== null &&
                !(this.msg instanceof InteractionCommandMessage) &&
                this.command?.continueOnReply &&
                this.handler.hasReplyTracker;

            const replyOptions = track ? { ...options, fetchMessage: true } : options,
                reply = await this.interactionContext.reply(data, replyOptions);

            if (track) {
                for (const message of ArrayUtil.guaranteeArray(reply)) {
                    if (this.handler.replyTracker.findTriggerId("reply", message.id) === null) {
                        this.handler.replyTracker.addReply(this.msg, message);
                    }
                }
            }

            return reply;
        } else if (this.handler != null) {
            return await this.handler.contextReply(this, data, options);
        } else if (this.msg != null) {
            return await this.msg.reply(data, options);
        }
    }

    async replyWithError(err, type, out, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (this.ephemeral && options.ephemeral == null) {
            options = { ...options, ephemeral: true };
        }

        if (this.processingReplySent && !this._processingReplyLanded) {
            this.abortProcessing();
            this.processingReplySent = false;
        }

        this.markReplied();

        if (this.isInteraction) {
            MessageHandler.logExecError(err, out);

            try {
                const errorPayload = MessageHandler.formatErrorOutput(err, out),
                    reportOptions = { ...options, throwOnFailure: true };

                return await this.interactionContext.reply(errorPayload, reportOptions);
            } catch (reportErr) {
                if (options.signal?.aborted) {
                    return null;
                }

                getLogger().error(`Reporting ${type} error failed:`, reportErr);
                return null;
            }
        }

        if (this.handler != null) {
            return await this.handler.contextReplyWithError(this, err, type, out, options);
        }

        return null;
    }

    async update(data, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.markReplied();

        if (this.isInteraction) {
            return await this.interactionContext.update(data, options);
        }
    }

    async deferReply(options) {
        options = ObjectUtil.guaranteeObject(options);

        if (this.isInteraction) {
            return await this.interactionContext.deferReply(options);
        }
    }

    async deferUpdate() {
        if (this.isInteraction) {
            return await this.interactionContext.deferUpdate();
        }
    }

    async showModal(modal) {
        if (this.isInteraction) {
            return await this.interactionContext.showModal(modal);
        }
    }

    async edit(data, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.markReplied();

        if (this.isInteraction) {
            return await this.interactionContext.update(data, options);
        }

        return await this.handler?.contextEdit(this, data, options);
    }

    async deleteReply() {
        if (this.isInteraction) {
            return await this.interaction.deleteReply();
        }

        return await this.handler?.contextDeleteReply(this);
    }

    _getOperationStack() {
        this._operationStack ??= [];
        return this._operationStack;
    }
}

export default CommandContext;
