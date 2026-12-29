import DiscordReplyRenderer from "./DiscordReplyRenderer.js";
import MessageLimiter from "./limits/MessageLimiter.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class DiscordReplySender {
    constructor(limits) {
        this.renderer = new DiscordReplyRenderer(limits);
    }

    replyToMessage(msg, data, options) {
        options = DiscordReplySender._createOptions(options);

        const reply = msg.reply.bind(msg);
        return this._sendMessage(reply, data, options);
    }

    sendTo(recipient, data, options) {
        options = DiscordReplySender._createOptions(options);

        const send = recipient.send.bind(recipient);
        return this._sendMessage(send, data, options);
    }

    editMessage(target, data, options) {
        options = DiscordReplySender._editOptions(options);

        const edit = FunctionUtil.guaranteeFunction(target, payload => target.edit(payload)),
            getEmptyPayload = () => ReplyView.applyClear({ content: " " }, options);

        return this._deliver(data, payload => this._dispatchMessage(edit, payload, getEmptyPayload, options), options);
    }

    async replyToInteraction(interaction, data, options) {
        options = DiscordReplySender._createOptions(options);

        if (!Array.isArray(data)) {
            return await this._sendInteractionReply(interaction, data, options);
        }

        options.fetchMessage = true;

        const replies = [];

        for (const item of data) {
            const reply = await this._sendInteractionReply(interaction, item, options);
            replies.push(reply);

            options.followUp = true;
        }

        return replies;
    }

    async updateInteraction(interaction, data, options) {
        if (Array.isArray(data)) {
            throw new HandlerError("An interaction update accepts one message");
        }

        options = DiscordReplySender._editOptions(options);

        const getEmptyPayload = () => ReplyView.applyClear({ content: " " }, options),
            send = payload => {
                if (interaction.deferred || interaction.replied) {
                    return interaction.editReply(payload);
                } else {
                    return this._respond(interaction, interaction.update, payload, options);
                }
            };

        const msg = await this._deliver(
            data,
            payload => this._dispatchMessage(send, payload, getEmptyPayload, options),
            options
        );

        options.session?.setMessage(msg, this._bindInteractionEditor(interaction));
        return msg;
    }

    static _createOptions(options) {
        options = ObjectUtil.guaranteeObject(options);

        const throwOnFailure = MessageLimiter.shouldThrow(options);
        return { ...options, clear: false, throwOnFailure };
    }

    static _editOptions(options) {
        options = ObjectUtil.guaranteeObject(options);

        const clear = options.clear ?? true,
            throwOnFailure = MessageLimiter.shouldThrow(options);

        return { ...options, clear, throwOnFailure };
    }

    static _getEmptyReplyPayload() {
        return { content: fmt(true)`${configEmoji("error")} Cannot send an empty message.` };
    }

    async _deliver(data, send, options) {
        const { signal, beforeSend, throwOnFailure } = options;

        signal?.throwIfAborted();

        const result = Util.maybeAsyncThen(
            () => this.renderer.prepare(data, options),
            payload => {
                signal?.throwIfAborted();

                if (throwOnFailure && DiscordReplyRenderer.isEmptyPayload(payload)) {
                    throw new HandlerError("Empty reply payload");
                }

                FunctionUtil.call(beforeSend);
                signal?.throwIfAborted();

                return send(payload);
            }
        );

        return await Util.raceSignal(result, signal);
    }

    async _dispatchMessage(send, payload, getEmptyPayload, options) {
        const { signal, throwOnFailure } = options;

        if (throwOnFailure) {
            return await send(payload);
        }

        if (!DiscordReplyRenderer.isEmptyPayload(payload)) {
            try {
                return await send(payload);
            } catch (err) {
                if (!isErrorCode("emptyMessage", err)) {
                    throw err;
                }
            }
        }

        signal?.throwIfAborted();

        const fallback = getEmptyPayload();
        return await send(fallback);
    }

    async _deleteOnAbort(result, signal) {
        try {
            const msg = await result;

            if (signal.aborted) {
                await msg.delete();
            }
        } catch {}
    }

    _sendMessage(send, data, options) {
        const signal = options.signal ?? null,
            deleteOnAbort = options.deleteOnAbort ?? false;

        return this._deliver(
            data,
            payload => {
                const result = this._dispatchMessage(send, payload, DiscordReplySender._getEmptyReplyPayload, options);

                if (deleteOnAbort && signal !== null) {
                    void this._deleteOnAbort(result, signal);
                }

                return result;
            },
            options
        );
    }

    _bindInteractionEditor(interaction) {
        const edit = interaction.editReply.bind(interaction);
        return (_, data, options) => this.editMessage(edit, data, options);
    }

    async _respond(interaction, send, payload, options) {
        const fetchMessage = options.fetchMessage ?? false;

        if (!fetchMessage) {
            return await send.call(interaction, payload);
        }

        const response = await send.call(interaction, { ...payload, withResponse: true });
        options.signal?.throwIfAborted();

        return response.resource?.message ?? (await interaction.fetchReply());
    }

    _sendInteractionReply(interaction, data, options) {
        const ephemeral = options.ephemeral ?? false,
            followUp = options.followUp ?? false,
            session = options.session ?? null;

        const send = payload => {
            if (interaction.deferred && !interaction.replied && !followUp) {
                if (interaction.ephemeral) {
                    session?.setEditor(this._bindInteractionEditor(interaction));
                }

                return interaction.editReply(payload);
            } else if (interaction.replied || interaction.deferred) {
                if (ephemeral) {
                    session?.setEditor((msg, data, options) => {
                        const edit = interaction.webhook.editMessage.bind(interaction.webhook, msg.id);
                        return this.editMessage(edit, data, options);
                    });
                }

                return interaction.followUp({ ...payload, ephemeral });
            }

            if (ephemeral) {
                session?.setEditor(this._bindInteractionEditor(interaction));
            }

            return this._respond(interaction, interaction.reply, { ...payload, ephemeral }, options);
        };

        return this._deliver(
            data,
            payload => this._dispatchMessage(send, payload, DiscordReplySender._getEmptyReplyPayload, options),
            options
        );
    }
}

export default DiscordReplySender;
