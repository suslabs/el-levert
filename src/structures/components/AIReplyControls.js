import { ButtonStyle } from "discord.js";

import ButtonComponent from "./ButtonComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import ReplyView from "../views/ReplyView.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, configEmoji } from "../text/format.js";

import Util from "../../util/Util.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";

class AIReplyControls {
    static cancelAction = "cancel";
    static followUpAction = "followup";

    constructor(view, reply) {
        this.view = view;
        this.reply = reply;

        this.followUps = [];
        this.conversation = null;
    }

    get hasFollowUps() {
        return !Util.empty(this.followUps);
    }

    setFollowUps(followUps, conversation) {
        this.followUps = followUps;
        this.conversation = conversation;

        this.view.session.interactionMode = getConfig().ai.followUpsAnyone
            ? InteractionModes.anyone
            : InteractionModes.authorOnly;
    }

    renderCancelRow() {
        const operation = this.view.session.operation;

        const id = this.view.buildCustomId(AIReplyControls.cancelAction, { scope: operation.id }),
            button = new ButtonComponent({ id, label: "Cancel", style: ButtonStyle.Danger });

        return new ControlRowComponent([button]);
    }

    renderFollowUpRow(followUps = this.followUps) {
        if (Util.empty(followUps)) {
            return [];
        }

        const buttons = followUps.map((_, i) => {
            const id = this.view.buildCustomId(AIReplyControls.followUpAction, { index: i });
            return new ButtonComponent({ id, label: String(i + 1) });
        });

        return [new ControlRowComponent(buttons)];
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (interaction.isModalSubmit()) {
            return false;
        }

        switch (componentId.action) {
            case AIReplyControls.cancelAction:
                return await this._handleCancel(ctx);
            case AIReplyControls.followUpAction:
                return await this._handleFollowUp(ctx, componentId.params.get("index"));
            default:
                return false;
        }
    }

    async _handleCancel(ctx) {
        return await ctx.runInteractionCancellation(async () => {
            const view = this.view.renderCancelled();
            await this.reply.finish(view, ctx);

            return true;
        });
    }

    async _handleFollowUp(ctx, arg) {
        const idx = Util.parseInt(arg),
            question = this.followUps[idx];

        if (typeof question === "undefined") {
            return false;
        } else if (getClient().checkComponent("managers", "aiManager", { throwErrors: false, altName: "AI" })) {
            await ctx.reply(fmt`${configEmoji("error")} AI is currently unavailable.`, { ephemeral: true });
            return true;
        }

        const interactionContext = ctx.interactionContext;

        return await ctx.runInteractionCommand(async () => {
            if (interactionContext.session.hasPendingAction) {
                await ctx.reply(fmt`${configEmoji("info")} A follow-up is already running.`, { ephemeral: true });
                return true;
            }

            return await interactionContext.runAction(() => this._answerFollowUp(ctx, question));
        });
    }

    _isCurrentSession(session) {
        return (
            this.view.session === session &&
            session.active &&
            getClient().interactionHandler.getSession(session.id) === session
        );
    }

    async _editButtons(session, data) {
        try {
            await getClient().replyDelivery.editMessage(session, data);
            return true;
        } catch (err) {
            if (
                isErrorCode("messageInaccessible", err) ||
                isErrorCode("channelInaccessible", err) ||
                isErrorCode("webhookInaccessible", err)
            ) {
                return false;
            }

            throw err;
        }
    }

    async _answerFollowUp(ctx, question) {
        const nextReply = new this.reply.constructor(ctx, this.conversation),
            session = ctx.interactionContext.session;

        let hidden = false;

        const onPublish = async () => {
            if (nextReply.replace) {
                this.view.closeSession();
            } else if (this._isCurrentSession(session)) {
                hidden = await this._editButtons(session, { components: [] });
            }
        };

        try {
            await nextReply.answer(question, onPublish);
        } finally {
            if (hidden && this._isCurrentSession(session)) {
                const view = new ReplyView(this.renderFollowUpRow());
                await this._editButtons(session, view);
            }
        }

        return true;
    }
}

export default AIReplyControls;
