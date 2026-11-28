import ComponentSession from "../ComponentSession.js";

import InteractionModes from "../InteractionModes.js";

import { getClient } from "../../../LevertClient.js";

import ObjectUtil from "../../../util/ObjectUtil.js";

class InteractionComponent {
    static customIdPrefix = "";
    static actionHandlers = null;

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        this.prefix = options.prefix ?? this.constructor.customIdPrefix;
        this.interactionMode = options.interactionMode ?? InteractionModes.ephemeralOthers;
        this.timeout = options.timeout ?? null;
        this.session = options.session ?? null;
    }

    get sessionId() {
        return this.session?.id ?? null;
    }

    buildCustomId(action, ...args) {
        return ComponentSession.createCustomId(this.prefix, action, this.session.id, ...args);
    }

    createSession(ctx, overrides) {
        overrides = ObjectUtil.guaranteeObject(overrides);

        const session = new ComponentSession(ctx, {
            component: this,
            interactionMode: this.interactionMode,
            timeout: this.timeout,
            ...overrides
        });

        this.session = session;
        getClient().interactionHandler.registerSession(session);

        return session;
    }

    async replyWithSession(ctx, payload, options, sessionOverrides) {
        options = ObjectUtil.guaranteeObject(options);

        const session = this.session ?? this.createSession(ctx, sessionOverrides),
            replyOptions = ctx.ephemeral ? { ephemeral: true, ...options } : options;

        try {
            const reply = await ctx.reply(payload, replyOptions);
            session.setMessage(reply);

            return reply;
        } catch (err) {
            getClient().interactionHandler.unregisterSession(session.id);

            if (this.session === session) {
                this.session = null;
            }

            if (session.component !== null && session.component.session === session) {
                session.component.session = null;
            }

            throw err;
        }
    }

    async destroy(disableComponents = true) {
        if (this.session === null) {
            return;
        }

        await this.session.destroy(disableComponents);
    }

    async handleInteraction(ctx) {
        const { componentId } = ctx.interactionContext;

        if (componentId.prefix !== this.prefix) {
            return false;
        }

        const handlers =
            typeof this.getActionHandlers === "function" ? this.getActionHandlers() : this.constructor.actionHandlers;

        const handler = handlers?.[componentId.action] ?? null;

        if (typeof handler !== "function") {
            return false;
        }

        return await handler.call(this, ctx, componentId);
    }
}

export default InteractionComponent;
