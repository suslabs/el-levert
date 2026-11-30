import InteractionModes from "./InteractionModes.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class InteractionContext {
    constructor({ interaction, componentId, delivery, session }) {
        this.interaction = interaction;
        this.componentId = componentId;
        this.delivery = delivery;
        this.session = session;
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

    async reply(data, options) {
        return await this.delivery.replyToInteraction(this.interaction, data, options);
    }

    async update(data, options) {
        return await this.delivery.updateInteraction(this.interaction, data, options);
    }

    async deferReply(options) {
        options = ObjectUtil.guaranteeObject(options);
        return await this.interaction.deferReply(options);
    }

    async deferUpdate() {
        const response = await this.interaction.deferUpdate();
        this.deferredUpdate = true;
        return response;
    }

    async showModal(modal) {
        return await this.interaction.showModal(modal);
    }
}

export default InteractionContext;
