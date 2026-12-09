import { Message, MessageType } from "discord.js";

class InteractionCommandMessage extends Message {
    constructor(interactionContext, content) {
        const interaction = interactionContext.interaction;

        super(interaction.client, {
            id: interaction.id,
            channel_id: interaction.channelId,
            guild_id: interaction.guildId,
            type: MessageType.Default,
            content
        });

        this.author = interaction.user;
        this.referencedMessage = interactionContext.message;

        this._interaction = interaction;

        Object.defineProperties(this, {
            channel: { value: interaction.channel, configurable: true },
            guild: { value: interaction.guild },
            member: { value: interaction.member }
        });
    }

    reply(data) {
        return this._interaction.editReply(data);
    }
}

export default InteractionCommandMessage;
