import Handler from "../Handler.js";
import InteractionTracker from "./tracker/InteractionTracker.js";
import ComponentSession from "../../structures/interaction/ComponentSession.js";

import CommandOperation from "../../structures/command/CommandOperation.js";
import InteractionContext from "../../structures/interaction/InteractionContext.js";

import { getClient, getLogger } from "../../LevertClient.js";

import { fmt, configEmoji } from "../../structures/text/format.js";

class InteractionHandler extends Handler {
    static $name = "interactionHandler";
    static priority = 1;

    constructor(enabled, options) {
        super(enabled, options);

        this.delivery = getClient().replyDelivery;
        this.tracker = new InteractionTracker(this.options.sweepInterval, { autoStart: false });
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

    *sessionsFor(ownerId) {
        for (const [, session] of this.tracker.entries()) {
            if (session.active && session.ownerId === ownerId) {
                yield session;
            }
        }
    }

    refreshSession(session) {
        return this.tracker.refreshItem(session);
    }

    async runSessionAction(ctx, action, acknowledge) {
        const { session, interaction } = ctx;

        return await session.runAction(async () => {
            if (this.getSession(session.id) !== session || !session.active) {
                await this._replyExpired(interaction, ctx.deferredUpdate);
                return false;
            }

            return await action();
        }, acknowledge);
    }

    runCommand(ctx, action) {
        const interactionContext = ctx.interactionContext;

        return getClient().commandHandler.runForUser(
            interactionContext.user.id,
            operation => ctx.runOperation(operation, action),
            {
                disableTimeout: ctx.command?.disableTimeout,
                onBusy: async msg => {
                    await interactionContext.reply(msg, { ephemeral: true });
                    return false;
                }
            }
        );
    }

    runIndependent(ctx, action) {
        const operation = new CommandOperation(ctx.interactionContext.user.id);
        return operation.run(() => ctx.runOperation(operation, action));
    }

    async runOperationAction(ctx, action) {
        return await this._runScopedOperation(ctx, action, false);
    }

    async runCancellation(ctx, action) {
        return await this._runScopedOperation(ctx, action, true);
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

        try {
            const session = this.tracker.getSession(componentId.sessionId);

            if (session === null || !session.active) {
                if (!interaction.replied && !interaction.deferred) {
                    await this._replyExpired(interaction);
                }

                return false;
            }

            if (!session.allows(interaction.user.id)) {
                const warning = fmt`${configEmoji("warn")} Only the owner can interact with this message.`;
                await this.delivery.replyToInteraction(interaction, warning, { ephemeral: true });

                return true;
            }

            const interactionContext = new InteractionContext({
                interaction,
                componentId,
                delivery: this.delivery,
                session,
                handler: this
            });

            const commandContext = session.context.clone({ interactionContext }),
                handled = await session.view.handleInteraction(commandContext);

            if (handled) {
                this.refreshSession(session);
            }

            return handled;
        } catch (err) {
            getLogger().error("Error while handling interaction:", err);

            const followUp = interaction.replied || interaction.deferred;

            await this.delivery
                .replyToInteraction(
                    interaction,
                    fmt`${configEmoji("error")} An error occurred while processing this interaction.`,
                    {
                        ephemeral: true,
                        followUp
                    }
                )
                .catch(replyErr => getLogger().error("Failed to send interaction error reply:", replyErr));

            return false;
        }
    }

    load() {
        this.tracker.start();
    }

    unload() {
        this.tracker.destroy();
    }

    async _runScopedOperation(ctx, action, cancel) {
        const interactionContext = ctx.interactionContext,
            { componentId, interaction, session, user } = interactionContext;

        const operation = session.operation,
            operationId = componentId.params.get("scope");

        if (operation === null || operation.id !== operationId) {
            await this._replyExpired(interaction);
            return false;
        }

        if (!operation.canCancelFor(user.id)) {
            const warning = fmt`${configEmoji("warn")} Only the owner can interact with this message.`;
            await this.delivery.replyToInteraction(interaction, warning, { ephemeral: true });

            return true;
        }

        await interactionContext.deferUpdate();

        if (this.getSession(session.id) === session && session.operation === operation) {
            const allowed = cancel ? operation.requestCancellation(user.id) : operation.canCancelFor(user.id);

            if (allowed) {
                return await action();
            }
        }

        await this._replyExpired(interaction, true);
        return false;
    }

    async _replyExpired(interaction, followUp = false) {
        const content = fmt`${configEmoji("warn")} This interaction has expired.`;
        return await this.delivery.replyToInteraction(interaction, content, { ephemeral: true, followUp });
    }
}

export default InteractionHandler;
