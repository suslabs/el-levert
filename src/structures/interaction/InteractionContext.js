import InteractionModes from "./InteractionModes.js";

import ObjectUtil from "../../util/ObjectUtil.js";

class InteractionContext {
    constructor({ interaction, componentId, handler, session }) {
        this.interaction = interaction;
        this.componentId = componentId;
        this.handler = handler;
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
        return await this.handler.interactionReply(this.interaction, data, options);
    }

    async update(data, options) {
        return await this.handler.interactionUpdate(this.interaction, data, options);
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
