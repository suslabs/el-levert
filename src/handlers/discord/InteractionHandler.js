import Handler from "../Handler.js";
import InteractionTracker from "./tracker/InteractionTracker.js";
import ComponentSession from "../../structures/interaction/ComponentSession.js";

import InteractionContext from "../../structures/interaction/InteractionContext.js";

import { getClient, getEmoji, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";

class InteractionHandler extends Handler {
    static $name = "interactionHandler";

    priority = 1;

    constructor(enabled, options) {
        super(enabled, options);

        this.delivery = getClient().replyDelivery;
    }

    registerSession(session) {
        return this.tracker.addSession(session);
    }

    unregisterSession(id) {
        return this.tracker.removeSession(id);
    }

    getSession(id) {
        return this.tracker.getSession(id);
    }

    async execute(interaction) {
        if (interaction == null) {
            return false;
        }

        const isComponent = interaction.isMessageComponent(),
            isModal = interaction.isModalSubmit();

        if (!isComponent && !isModal) {
            return false;
        }

        const componentId = ComponentSession.parseCustomId(interaction.customId);

        if (componentId === null) {
            return false;
        }

        const session = this.tracker.getSession(componentId.sessionId);

        if (session === null || !session.active) {
            if (!interaction.replied && !interaction.deferred) {
                await this.delivery.replyToInteraction(
                    interaction,
                    `${getEmoji("warn")} This interaction has expired.`,
                    {
                        ephemeral: true
                    }
                );
            }

            return false;
        }

        if (!session.allows(interaction.user.id)) {
            const warning = `${getEmoji("warn")} Only the owner can interact with this message.`;
            await this.delivery.replyToInteraction(interaction, warning, { ephemeral: true });
            return true;
        }

        const interactionContext = new InteractionContext({
            interaction,
            componentId,
            delivery: this.delivery,
            session
        });

        const commandContext = session.context.clone({ interactionContext });

        try {
            const handled = await session.view.handleInteraction(commandContext);

            if (handled) {
                this.tracker.refreshItem(session);
            }

            return handled;
        } catch (err) {
            getLogger().error("Error while handling interaction:", err);

            if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
                await this.delivery.replyToInteraction(
                    interaction,
                    `${getEmoji("error")} An error occurred while processing this interaction.`,
                    {
                        ephemeral: true
                    }
                );
            }

            return false;
        }
    }

    load() {
        const sweepInterval = this.options.sweepInterval ?? 30 / Util.durationSeconds.milli;
        this.tracker = new InteractionTracker(sweepInterval);
    }

    unload() {
        this.tracker.destroy();
    }
}

export default InteractionHandler;
