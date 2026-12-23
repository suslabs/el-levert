import InteractionCommandMessage from "./InteractionCommandMessage.js";

import InteractionModes from "./InteractionModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import CommandError from "../../errors/CommandError.js";

class InteractionContext {
    constructor(data) {
        const { interaction, componentId, delivery, session, handler } = data;

        this.interaction = interaction;
        this.componentId = componentId;

        this.delivery = delivery;
        this.session = session;
        this.handler = handler;

        this.deferredUpdate = false;
    }

    get user() {
        return this.interaction.user;
    }

    get message() {
        return this.interaction.message ?? null;
    }

    get isViewOwner() {
        return this.user.id === this.session.ownerId;
    }

    get canUpdateView() {
        return this.isViewOwner || this.session.interactionMode === InteractionModes.anyone;
    }

    async runAction(action, acknowledge = () => this.deferUpdate()) {
        return await this.handler.runSessionAction(this, action, acknowledge);
    }

    executeCommand(name, argsText = "", options) {
        options = ObjectUtil.guaranteeObject(options);

        if (this.interaction.replied || this.interaction.deferred) {
            throw new CommandError("This interaction has already been used to respond");
        }

        const content = `${getConfig().cmdPrefix}${name} ${argsText}`.trimEnd(),
            msg = new InteractionCommandMessage(this, content);

        return getClient().commandHandler.execute(msg, {
            interactionContext: this,
            ephemeral: options.ephemeral ?? true
        });
    }

    async reply(data, options) {
        return await this.delivery.replyToInteraction(this.interaction, data, options);
    }

    async update(data, options) {
        return await this.delivery.updateInteraction(this.interaction, data, options);
    }

    async deferReply(options) {
        options = ObjectUtil.guaranteeObject(options);

        if (this.interaction.deferred || this.interaction.replied) {
            return;
        }

        return await this.interaction.deferReply(options);
    }

    async deferUpdate() {
        if (this.deferredUpdate) {
            return;
        }

        const response = await this.interaction.deferUpdate();
        this.deferredUpdate = true;
        return response;
    }

    async showModal(modal) {
        return await this.interaction.showModal(modal);
    }
}

export default InteractionContext;
