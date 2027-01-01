import { randomUUID } from "node:crypto";

import InteractionModes from "./InteractionModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class ComponentSession {
    static createCustomId(prefix, action, sessionId, params) {
        const parts = [prefix, action, sessionId].map(String);

        if (parts.some(part => Util.empty(part))) {
            throw new HandlerError("Component ID segments cannot be empty");
        }

        const route = parts.map(encodeURIComponent).join(ComponentSession._customIdSeparator),
            query = params == null ? "" : new URLSearchParams(params).toString(),
            id = Util.empty(query) ? route : `${route}?${query}`;

        ComponentSession._checkCustomIdLength(id);
        return id;
    }

    static parseCustomId(customId) {
        if (customId == null) {
            return null;
        }

        ComponentSession._checkCustomIdLength(customId);

        const [route, query] = Util.splitAt(customId, "?"),
            parts = route.split(ComponentSession._customIdSeparator);

        if (parts.length !== 3 || parts.some(part => Util.empty(part))) {
            return null;
        }

        try {
            const [prefix, action, sessionId] = parts.map(decodeURIComponent);
            return { prefix, action, sessionId, params: new URLSearchParams(query) };
        } catch {
            return null;
        }
    }

    constructor(ctx, options) {
        options = ObjectUtil.guaranteeObject(options);

        this.id = options.id ?? randomUUID();
        this.ownerId = options.ownerId ?? ctx.author.id;

        this.active = true;

        this.context = ctx;
        this.view = options.view;

        this.interactionMode = options.interactionMode ?? InteractionModes.ephemeralOthers;
        this.timeout = options.timeout ?? getConfig().commands.interactionTimeout;
        this.onDestroy = options.onDestroy ?? null;

        this._operation = options.operation ?? null;
        this._pendingAction = null;

        if (Object.hasOwn(options, "message")) {
            this.message = options.message ?? null;
        } else if (typeof ctx.getReply === "function") {
            this.message = ctx.getReply() ?? null;
        } else {
            this.message = null;
        }

        this._editor = null;
    }

    get operation() {
        return this._operation;
    }

    get hasPendingAction() {
        return this._pendingAction !== null;
    }

    allows(userId) {
        return this.interactionMode !== InteractionModes.authorOnly || this.ownerId === userId;
    }

    bindOperation(operation) {
        if (!this.active || this._operation !== null) {
            throw new HandlerError("This session cannot bind an operation");
        }

        this._operation = operation;
    }

    releaseOperation() {
        getClient().interactionHandler.refreshSession(this);
        this._operation = null;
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
                await Util.maybeAsyncFinally(acknowledge, () => previous);
            }

            return await action();
        } finally {
            release();

            if (this._pendingAction === pending) {
                this._pendingAction = null;
            }
        }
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

    async edit(data, options) {
        if (this._editor === null) {
            return await getClient().replyDelivery.editMessage(this.message, data, options);
        } else {
            return await this._editor(this.message, data, options);
        }
    }

    close() {
        if (!this.active) {
            return false;
        }

        this.active = false;
        this._operation = null;

        return true;
    }

    async destroy(disableComponents = true) {
        if (!this.close()) {
            return;
        }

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

    static _checkCustomIdLength(id) {
        if (id.length > ComponentSession._maxCustomIdLength) {
            throw new HandlerError(`Component ID exceeds the ${ComponentSession._maxCustomIdLength}-character limit`);
        }
    }

    async _disableMessageComponents() {
        if (Util.empty(this.message.components)) {
            return;
        }

        const disabledRows = this.message.components.map(row => {
            const rawRow = row.toJSON();
            return {
                ...rawRow,
                components: rawRow.components.map(comp => {
                    const route = ComponentSession.parseCustomId(comp.custom_id);
                    return route?.sessionId === this.id ? { ...comp, disabled: true } : comp;
                })
            };
        });

        await this.edit({ components: disabledRows }, { clear: false });
    }
}

export default ComponentSession;
