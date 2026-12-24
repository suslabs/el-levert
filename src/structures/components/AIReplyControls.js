import ReplyView from "../views/ReplyView.js";
import ButtonComponent from "./ButtonComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, configEmoji } from "../text/format.js";

import Util from "../../util/Util.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";

import HandlerError from "../../errors/HandlerError.js";

class AIReplyControls {
    static followUpAction = "followup";

    constructor(view, createReply = null) {
        this.view = view;
        this.createReply = createReply;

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

        if (interaction.isModalSubmit() || componentId.action !== AIReplyControls.followUpAction) {
            return false;
        }

        return await this._handleFollowUp(ctx, componentId.params.get("index"));
    }

    async _handleFollowUp(ctx, arg) {
        const idx = Util.parseInt(arg),
            followUp = this.followUps[idx];

        if (typeof followUp === "undefined") {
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

            return await interactionContext.runAction(() => this._answerFollowUp(ctx, followUp));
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

    async _answerFollowUp(ctx, followUp) {
        FunctionUtil.requireFunction(this.createReply, HandlerError, "Follow-up handler is unavailable");

        const nextReply = this.createReply(ctx, this.conversation, followUp);

        const session = ctx.interactionContext.session;

        let hidden = false;

        const onPublish = async () => {
            if (nextReply.replace) {
                this.view.closeSession();
            } else if (this._isCurrentSession(session)) {
                hidden = await this._editButtons(session, { components: [] });
            }
        };

        try {
            await nextReply.answerFollowUp(onPublish);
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
