import { randomUUID } from "node:crypto";

import InteractionModes from "./InteractionModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class ComponentSession {
    static createCustomId(prefix, action, sessionId, ...args) {
        const parts = [prefix, action, ...args, sessionId].map(String);

        if (parts.some(part => part.includes(ComponentSession._customIdSeparator))) {
            throw new HandlerError("Component ID segments cannot contain colons.");
        } else if (parts.some(part => Util.empty(part))) {
            throw new HandlerError("Component ID segments cannot be empty.");
        }

        const id = parts.join(ComponentSession._customIdSeparator);

        if (id.length > ComponentSession._maxCustomIdLength) {
            throw new HandlerError("Component ID exceeds the transport length limit.");
        }

        return id;
    }

    static parseCustomId(customId) {
        const parts = customId.split(ComponentSession._customIdSeparator);

        if (
            customId.length > ComponentSession._maxCustomIdLength ||
            parts.length < 3 ||
            parts.some(part => Util.empty(part))
        ) {
            return null;
        }

        const [prefix, action] = parts,
            args = parts.slice(2, -1),
            sessionId = Util.last(parts);

        return { prefix, action, args, sessionId };
    }

    constructor(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.id = options.id ?? randomUUID();
        this.ownerId = options.ownerId ?? ctx.author.id;
        this.context = ctx;
        this.view = options.view;

        this.interactionMode = options.interactionMode ?? InteractionModes.ephemeralOthers;
        this.timeout = options.timeout ?? getConfig().interactionTimeout;
        this.onDestroy = options.onDestroy ?? null;

        if (Object.hasOwn(options, "message")) {
            this.message = options.message ?? null;
        } else if (typeof ctx.getReply === "function") {
            this.message = ctx.getReply() ?? null;
        } else {
            this.message = null;
        }

        this.active = true;
        this._editor = null;
        this._pendingAction = null;
    }

    get hasPendingAction() {
        return this._pendingAction !== null;
    }

    setMessage(message, editor) {
        this.message = message;

        if (this._editor !== null && typeof editor === "function") {
            this._editor = editor;
        }
    }

    setEditor(editor) {
        this._editor = editor;
    }

    async edit(data) {
        if (this._editor === null) {
            return await this.message.edit(data);
        }

        return await this._editor(this.message, data);
    }

    allows(userId) {
        return this.interactionMode !== InteractionModes.authorOnly || this.ownerId === userId;
    }

    async runAction(action, acknowledge) {
        const previous = this._pendingAction;

        let release;

        const pending = new Promise(resolve => {
            release = resolve;
        });
        this._pendingAction = pending;

        try {
            if (previous !== null) {
                await acknowledge().finally(() => previous);
            }

            return await action();
        } finally {
            release();

            if (this._pendingAction === pending) {
                this._pendingAction = null;
            }
        }
    }

    async destroy(disableComponents = true) {
        if (!this.active) {
            return;
        }

        this.active = false;

        if (disableComponents && this.message !== null) {
            try {
                await this._disableMessageComponents();
            } catch (err) {
                getLogger().debug("Could not disable components on session expiry:", err);
            }
        }

        if (typeof this.onDestroy === "function") {
            await this.onDestroy(this);
        }
    }

    static _customIdSeparator = ":";
    static _maxCustomIdLength = 100;

    async _disableMessageComponents() {
        if (Util.empty(this.message.components)) {
            return;
        }

        const disabledRows = this.message.components.map(row => {
            const rawRow = row.toJSON();
            return {
                ...rawRow,
                components: rawRow.components.map(comp => {
                    const route = comp.custom_id == null ? null : ComponentSession.parseCustomId(comp.custom_id);
                    return route?.sessionId === this.id ? { ...comp, disabled: true } : comp;
                })
            };
        });

        await getClient().replyDelivery.editMessage(this, { components: disabledRows });
    }
}

export default ComponentSession;
