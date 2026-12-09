import ReplyView from "./ReplyView.js";
import RawReplyComponent from "../components/RawReplyComponent.js";
import ComponentSession from "../interaction/ComponentSession.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient } from "../../LevertClient.js";

import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class InteractiveView extends ReplyView {
    static customIdPrefix = "";
    static routePrefixes = null;

    constructor(options) {
        super();
        options = ObjectUtil.guaranteeObject(options);

        if (typeof this.handleInteraction !== "function") {
            throw new HandlerError("An interactive view must handle its actions");
        }

        this._childHandleInteraction = this.handleInteraction;
        this.handleInteraction = this._handleInteraction.bind(this);

        this.prefix = options.prefix ?? this.constructor.customIdPrefix;
        this.interactionMode = options.interactionMode ?? InteractionModes.ephemeralOthers;
        this.timeout = options.timeout ?? null;

        this.session = null;
    }

    buildCustomId(action, params) {
        return ComponentSession.createCustomId(this.prefix, action, this.session.id, params);
    }

    createSession(ctx, overrides) {
        overrides = ObjectUtil.guaranteeObject(overrides);

        if (this.session !== null) {
            throw new HandlerError("This view already has a session");
        }

        this.session = new ComponentSession(ctx, {
            view: this,
            interactionMode: ctx.ephemeral ? InteractionModes.authorOnly : this.interactionMode,
            timeout: this.timeout,
            ...overrides
        });
        return this.session;
    }

    async publish(ctx, build, options) {
        options = ObjectUtil.guaranteeObject(options);

        const { sessionOptions, recipient, replyOptions } = options,
            session = this.createSession(ctx, sessionOptions);

        try {
            const view = await build(),
                sendOptions = {
                    ...replyOptions,
                    session,
                    fetchMessage: true,
                    beforeSend: () => getClient().interactionHandler.registerSession(session)
                };

            const reply =
                recipient == null
                    ? await ctx.reply(view, sendOptions)
                    : await getClient().replyDelivery.sendTo(recipient, view, sendOptions);

            if (reply == null) {
                this.closeSession();
            } else {
                session.setMessage(reply);
            }

            return reply;
        } catch (err) {
            this.closeSession();
            throw err;
        }
    }

    async fork(ctx, state) {
        if (typeof this._cloneView !== "function") {
            throw new HandlerError("This view does not support private forks");
        }

        const { interaction, user, deferredUpdate } = ctx.interactionContext;

        const clone = this._cloneView(ObjectUtil.guaranteeObject(state));

        if (!interaction.deferred && !interaction.replied) {
            await ctx.deferReply({ ephemeral: true });
        }

        return await clone.send(ctx, {
            sessionOptions: { ownerId: user.id, interactionMode: InteractionModes.authorOnly, message: null },
            replyOptions: { ephemeral: true, followUp: deferredUpdate }
        });
    }

    async update(ctx, data, ...controls) {
        const clear = new RawReplyComponent({ content: "", embeds: [], attachments: [], components: [] }),
            view = ReplyView.compose(data, ...controls);

        return await ctx.update(new ReplyView([clear, ...view.parts]), { fetchMessage: true, session: this.session });
    }

    closeSession() {
        this._detachSession()?.close();
    }

    async destroy(disableComponents = true) {
        await this._detachSession()?.destroy(disableComponents);
    }

    _detachSession() {
        const session = this.session;

        if (session !== null) {
            getClient().interactionHandler.unregisterSession(session.id);
            this.session = null;
        }

        return session;
    }

    _handleInteraction(ctx) {
        const prefix = ctx.interactionContext.componentId.prefix,
            routes = this.constructor.routePrefixes,
            matches = routes === null ? prefix === this.prefix : routes.has(prefix);

        if (!matches) {
            return false;
        }

        return this._childHandleInteraction.call(this, ctx);
    }
}

export default InteractiveView;
