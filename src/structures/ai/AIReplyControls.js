import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

import InteractionComponent from "../interaction/components/InteractionComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";

class AIReplyControls extends InteractionComponent {
    static customIdPrefix = "ai";
    static cancelAction = "cancel";
    static followUpAction = "followup";

    constructor(reply, options) {
        super({
            interactionMode: InteractionModes.authorOnly,
            ...options
        });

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
        this.session.interactionMode = getConfig().ai.followUpsAnyone
            ? InteractionModes.anyone
            : InteractionModes.authorOnly;
    }

    renderCancelRow() {
        const button = new ButtonBuilder()
            .setCustomId(this.buildCustomId(AIReplyControls.cancelAction))
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Danger);

        return new ActionRowBuilder().addComponents(button);
    }

    renderFollowUpRow() {
        if (!this.hasFollowUps) {
            return [];
        }

        const buttons = this.followUps.map((_, i) =>
            new ButtonBuilder()
                .setCustomId(this.buildCustomId(AIReplyControls.followUpAction, i))
                .setLabel(String(i + 1))
                .setStyle(ButtonStyle.Secondary)
        );

        return [new ActionRowBuilder().addComponents(buttons)];
    }

    async handleInteraction(ctx) {
        const { componentId } = ctx.interactionContext;

        if (componentId.prefix !== this.prefix) {
            return false;
        }

        switch (componentId.action) {
            case AIReplyControls.cancelAction:
                return await this._handleCancel(ctx);
            case AIReplyControls.followUpAction:
                return await this._handleFollowUp(ctx, componentId.args);
            default:
                return false;
        }
    }

    async _handleCancel(ctx) {
        if (this.hasFollowUps) {
            return false;
        }

        await this.reply.cancel();
        await ctx.update(this.reply.view.renderCancelled());

        return true;
    }

    async _handleFollowUp(ctx, args) {
        if (!this.hasFollowUps) {
            return false;
        } else if (getClient().checkComponent("managers", "aiManager", { throwErrors: false, altName: "AI" })) {
            await ctx.reply(`${getEmoji("error")} AI is currently unavailable.`, { ephemeral: true });
            return true;
        }

        const idx = Util.parseInt(Util.first(args)),
            question = this.followUps[idx] ?? null;

        if (question === null) {
            return false;
        }

        const nextReply = new this.reply.constructor(ctx, this.conversation);

        if (nextReply.replace) {
            await nextReply.answer(question);
            getClient().interactionHandler.unregisterSession(this.session.id);
        } else {
            await this._hideButtonsWhile(() => nextReply.answer(question));
        }

        return true;
    }

    async _hideButtonsWhile(callback) {
        const msg = this.session.message,
            hidden = msg.edit({ components: [] });

        try {
            return await callback();
        } finally {
            await hidden;
            await msg.edit({ components: this.renderFollowUpRow() });
        }
    }
}

export default AIReplyControls;
