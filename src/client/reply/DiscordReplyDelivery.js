import DiscordReplyRenderer from "./DiscordReplyRenderer.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class DiscordReplyDelivery {
    constructor(limits) {
        this.renderer = new DiscordReplyRenderer(limits);
    }

    dispatch(send, payload, options) {
        options = ObjectUtil.guaranteeObject(options);

        const signal = options.signal ?? null,
            beforeSend = options.beforeSend ?? null;

        signal?.throwIfAborted();

        if (typeof beforeSend === "function") {
            beforeSend();
        }

        return send(payload);
    }

    async sendTo(recipient, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const payload = await this.renderer.prepare(data, options);
        return await this.dispatch(recipient.send.bind(recipient), payload, options);
    }

    async editMessage(message, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        const payload = await this.renderer.prepare(data, options);
        return await this.dispatch(message.edit.bind(message), payload, options);
    }

    async replyToInteraction(interaction, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (!Array.isArray(data)) {
            return await this._sendInteractionReply(interaction, data, options);
        }

        const replies = [];

        const replyOptions = { ...options, fetchMessage: true };

        for (const item of data) {
            const followUp = !Util.empty(replies);
            replies.push(await this._sendInteractionReply(interaction, item, replyOptions, followUp));
        }

        return replies;
    }

    async updateInteraction(interaction, data, options) {
        options = ObjectUtil.guaranteeObject(options);

        if (Array.isArray(data)) {
            throw new HandlerError("An interaction update accepts one message");
        }

        const session = options.session ?? null,
            fetchMessage = options.fetchMessage ?? false;

        const payload = await this.renderer.prepare(data, options);

        let msg;

        if (interaction.deferred || interaction.replied) {
            msg = await this.dispatch(interaction.editReply.bind(interaction), payload, options);
        } else {
            msg = await this._respond(interaction, interaction.update, payload, fetchMessage, options);
        }

        session?.setMessage(msg, (_, data) => interaction.editReply(data));
        return msg;
    }

    async _respond(interaction, send, payload, fetchMessage, options) {
        send = send.bind(interaction);

        if (!fetchMessage) {
            return await this.dispatch(send, payload, options);
        }

        const response = await this.dispatch(send, { ...payload, withResponse: true }, options);
        return response.resource?.message ?? (await interaction.fetchReply());
    }

    async _sendInteractionReply(interaction, data, options, followUp = false) {
        const ephemeral = options.ephemeral ?? false,
            session = options.session ?? null,
            fetchMessage = options.fetchMessage ?? false;

        followUp ||= options.followUp === true;

        const payload = await this.renderer.prepare(data, options);

        if (interaction.deferred && !interaction.replied && !followUp) {
            if (interaction.ephemeral) {
                session?.setEditor((_, data) => interaction.editReply(data));
            }

            return await this.dispatch(interaction.editReply.bind(interaction), payload, options);
        } else if (interaction.replied || interaction.deferred) {
            if (ephemeral) {
                session?.setEditor((msg, data) => interaction.webhook.editMessage(msg.id, data));
            }

            return await this.dispatch(interaction.followUp.bind(interaction), { ...payload, ephemeral }, options);
        }

        if (ephemeral) {
            session?.setEditor((_, data) => interaction.editReply(data));
        }

        return await this._respond(interaction, interaction.reply, { ...payload, ephemeral }, fetchMessage, options);
    }
}

export default DiscordReplyDelivery;
