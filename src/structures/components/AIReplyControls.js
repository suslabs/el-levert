import { ButtonStyle } from "discord.js";

import ButtonComponent from "./ButtonComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import ReplyView from "../views/ReplyView.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";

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
        const id = this.view.buildCustomId(AIReplyControls.cancelAction),
            button = new ButtonComponent({ id, label: "Cancel", style: ButtonStyle.Danger });

        return new ControlRowComponent([button]);
    }

    renderFollowUpRow(followUps = this.followUps) {
        if (Util.empty(followUps)) {
            return [];
        }

        const buttons = followUps.map((_, i) => {
            const id = this.view.buildCustomId(AIReplyControls.followUpAction, i);
            return new ButtonComponent({ id, label: String(i + 1) });
        });

        return [new ControlRowComponent(buttons)];
    }

    async handleInteraction(ctx) {
        const { componentId } = ctx.interactionContext;

        switch (componentId.action) {
            case AIReplyControls.cancelAction:
                return (
                    Util.empty(componentId.args) &&
                    (await ctx.interactionContext.runAction(() => this._handleCancel(ctx)))
                );
            case AIReplyControls.followUpAction:
                return Util.single(componentId.args) && (await this._handleFollowUp(ctx, Util.first(componentId.args)));
            default:
                return false;
        }
    }

    async _handleCancel(ctx) {
        if (this.hasFollowUps) {
            return false;
        }

        await this.reply.cancel();
        await ctx.update(this.view.renderCancelled());

        return true;
    }

    async _handleFollowUp(ctx, arg) {
        if (!this.hasFollowUps) {
            return false;
        } else if (getClient().checkComponent("managers", "aiManager", { throwErrors: false, altName: "AI" })) {
            await ctx.reply(`${getEmoji("error")} AI is currently unavailable.`, { ephemeral: true });
            return true;
        }

        const idx = Util.parseInt(arg),
            question = this.followUps[idx] ?? null;

        if (question === null) {
            return false;
        }

        const session = ctx.interactionContext.session;

        if (session.hasPendingAction) {
            await ctx.reply(`${getEmoji("info")} A follow-up is already running.`, { ephemeral: true });
            return true;
        }

        return await ctx.interactionContext.runAction(() => this._answerFollowUp(ctx, question));
    }

    async _answerFollowUp(ctx, question) {
        const nextReply = new this.reply.constructor(ctx, this.conversation);

        if (nextReply.replace) {
            await nextReply.answer(question);
            this.view.closeSession();
        } else {
            await this._hideButtonsWhile(() => nextReply.answer(question));
        }

        return true;
    }

    async _hideButtonsWhile(callback) {
        const session = this.view.session;

        const delivery = getClient().replyDelivery;

        await delivery.editMessage(session, { components: [] });

        try {
            return await callback();
        } finally {
            await delivery.editMessage(session, new ReplyView(this.renderFollowUpRow()));
        }
    }
}

export default AIReplyControls;
