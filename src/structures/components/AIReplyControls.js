import { ActionRowBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import AIReplyHistory from "../ai/AIReplyHistory.js";
import AttachmentComponent from "./AttachmentComponent.js";
import ButtonComponent from "./ButtonComponent.js";
import ContentComponent from "./ContentComponent.js";
import ControlRowComponent from "./ControlRowComponent.js";
import ReplyView from "../views/ReplyView.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, configEmoji, table } from "../text/format.js";

import Util from "../../util/Util.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import ReminderCommandUtil from "../../util/commands/ReminderCommandUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class AIReplyControls {
    static followUpAction = "followup";
    static backAction = "back";
    static forwardAction = "forward";
    static siblingAction = "sibling";
    static askAction = "ask";
    static askModalAction = "ask-modal";
    static askField = "question";
    static reminderAction = "reminder";
    static traceAction = "trace";

    constructor(view, createReply = null) {
        this.view = view;
        this.createReply = createReply;

        this.history = new AIReplyHistory();

        this.followUps = [];
        this.conversation = null;
        this.trace = [];
        this.reminders = [];
    }

    get hasFollowUps() {
        return !Util.empty(this.followUps);
    }

    get hasTrace() {
        return Boolean(getConfig().ai.enableTrace) && !Util.empty(this.trace);
    }

    get hasReminders() {
        return !Util.empty(this.reminders);
    }

    get canEditInPlace() {
        return Boolean(getConfig().ai.followUpsEditAnswer) && this.view.session !== null;
    }

    get hasActiveControls() {
        return (
            this.hasFollowUps ||
            this.hasTrace ||
            this.hasReminders ||
            this.createReply !== null ||
            this.history.canGoBack
        );
    }

    setFollowUps(followUps, conversation) {
        this.followUps = followUps;
        this.conversation = conversation;

        this.view.session.interactionMode = getConfig().ai.followUpsAnyone
            ? InteractionModes.anyone
            : InteractionModes.authorOnly;
    }

    setTrace(trace) {
        this.trace = Array.isArray(trace) ? trace : [];
    }

    setActiveNode(node, msg = null) {
        this.history.setActive(node.id);

        this.followUps = node.result.followUps;
        this.conversation = node.conversation;
        this.trace = Array.isArray(node.result.trace) ? node.result.trace : [];
        this.reminders = Array.isArray(node.result.reminders) ? node.result.reminders : [];

        this.view.setNode(node);

        if (this.view.session !== null) {
            this.view.session.interactionMode = getConfig().ai.followUpsAnyone
                ? InteractionModes.anyone
                : InteractionModes.authorOnly;
        }

        if (Util.nonemptyString(msg?.id)) {
            getClient().aiManager.saveConversation(msg.id, node.conversation);
        }
    }

    recordCompletion(question, followUp, result, conversation, msg) {
        const data = { question, followUp, result, conversation };

        let node;

        if (this.history.rootId === null) {
            node = this.history.addRoot(data);
        } else {
            node = this.history.addChild(this.history.activeId, data);
        }

        this.setActiveNode(node, msg);
        return node;
    }

    renderCancelledRows() {
        if (!this.canEditInPlace || this.history.active === null) {
            return [];
        }

        const backButton = new ButtonComponent({
            id: this.view.buildCustomId(AIReplyControls.backAction),
            emoji: "◀",
            label: "Back"
        });

        return [new ControlRowComponent([backButton])];
    }

    renderRows(followUps = this.followUps, trace = this.trace, reminders = this.reminders) {
        const rows = [];

        if (!Util.empty(followUps)) {
            const buttons = followUps.map((_, i) => {
                const id = this.view.buildCustomId(AIReplyControls.followUpAction, { index: i });
                return new ButtonComponent({ id, label: String(i + 1) });
            });

            rows.push(new ControlRowComponent(buttons));
        }

        const navButtons = [];

        if (this.canEditInPlace && (this.history.canGoBack || this.history.canGoForward)) {
            const canBack = this.history.canGoBack || this.view.showingCancelled;

            navButtons.push(
                new ButtonComponent({
                    id: this.view.buildCustomId(AIReplyControls.backAction),
                    emoji: "◀",
                    disabled: !canBack
                }),
                new ButtonComponent({
                    id: this.view.buildCustomId(AIReplyControls.forwardAction),
                    emoji: "▶",
                    disabled: !this.history.canGoForward
                })
            );

            const branch = this.history.getBranchInfo();

            if (branch !== null) {
                navButtons.push(
                    new ButtonComponent({
                        id: this.view.buildCustomId(AIReplyControls.siblingAction),
                        label: `${branch.index}/${branch.count}`,
                        style: ButtonStyle.Secondary
                    })
                );
            }
        }

        if (this.createReply !== null) {
            navButtons.push(
                new ButtonComponent({
                    id: this.view.buildCustomId(AIReplyControls.askAction),
                    label: "Ask…",
                    style: ButtonStyle.Secondary
                })
            );
        }

        if (!Util.empty(navButtons)) {
            rows.push(new ControlRowComponent(navButtons));
        }

        const extraButtons = [];

        if (Array.isArray(reminders) && !Util.empty(reminders)) {
            for (let i = 0; i < reminders.length; i++) {
                const proposal = reminders[i],
                    baseLabel = Util.single(reminders) ? "Set reminder" : `Set reminder ${i + 1}`;

                extraButtons.push(
                    new ButtonComponent({
                        id: this.view.buildCustomId(AIReplyControls.reminderAction, { index: i }),
                        label: proposal.created ? "Reminder set" : baseLabel,
                        style: proposal.created ? ButtonStyle.Secondary : ButtonStyle.Success,
                        disabled: proposal.created === true
                    })
                );
            }
        }

        if (Boolean(getConfig().ai.enableTrace) && !Util.empty(trace)) {
            const traceId = this.view.buildCustomId(AIReplyControls.traceAction);
            extraButtons.push(new ButtonComponent({ id: traceId, label: "Trace" }));
        }

        if (!Util.empty(extraButtons)) {
            rows.push(new ControlRowComponent(extraButtons));
        }

        return rows;
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext,
            isModal = interaction.isModalSubmit(),
            action = componentId.action;

        if (action === AIReplyControls.askAction && !isModal) {
            return await this._openAskModal(ctx);
        } else if (action === AIReplyControls.askModalAction && isModal) {
            return await this._submitAskModal(ctx);
        } else if (isModal) {
            return false;
        }

        switch (action) {
            case AIReplyControls.followUpAction:
                return await this._handleFollowUp(ctx, componentId.params.get("index"));
            case AIReplyControls.backAction:
            case AIReplyControls.forwardAction:
            case AIReplyControls.siblingAction:
                return await this._handleNavigation(ctx, action);
            case AIReplyControls.reminderAction:
                return await this._handleReminder(ctx, componentId.params.get("index"));
            case AIReplyControls.traceAction:
                return await this._handleTrace(ctx);
            default:
                return false;
        }
    }

    static _formatTrace(trace) {
        const rows = trace.map(entry => {
            if (entry.kind === "tool") {
                return ["tool", entry.name, "-", entry.ok ? "ok" : "error", `${entry.elapsedMs}ms`, entry.error ?? "-"];
            }

            const detail = [
                entry.status !== null ? `HTTP ${entry.status}` : null,
                entry.forcedTool !== null ? `forced:${entry.forcedTool}` : null,
                entry.thinkingFallback ? "no-think" : null,
                entry.tokens > 0 ? `${entry.tokens} tok` : null,
                entry.reason
            ]
                .filter(Boolean)
                .join(", ");

            return [
                "model",
                entry.model,
                String(entry.key),
                entry.outcome,
                `${entry.elapsedMs}ms`,
                Util.empty(detail) ? "-" : Util.trimString(detail, 80)
            ];
        });

        return table(rows, {
            header: [["Kind", "Target", "Key", "Outcome", "Time", "Detail"]],
            style: "square",
            horizontalRules: "none",
            verticalRules: "inner",
            sectionRules: true,
            language: "txt"
        });
    }

    async _handleReminder(ctx, arg) {
        if (!(await this._requireOwner(ctx))) {
            return true;
        }

        const idx = Util.parseInt(arg),
            proposal = this.reminders[idx];

        if (typeof proposal === "undefined") {
            return false;
        } else if (proposal.created === true) {
            await ctx.reply(fmt`${configEmoji("info")} This reminder has already been set.`, { ephemeral: true });
            return true;
        }

        const interactionContext = ctx.interactionContext,
            { session, user } = interactionContext;

        return await ctx.runInteractionCommand(async () => {
            if (session.hasPendingAction || session.operation !== null) {
                await ctx.reply(fmt`${configEmoji("info")} Another action is already running.`, { ephemeral: true });
                return true;
            }

            return await interactionContext.runAction(async () => {
                let reminder;

                try {
                    reminder = await getClient().reminderManager.add(user.id, proposal.intent, proposal.message);
                } catch (err) {
                    if (err.name !== "ReminderError") {
                        throw err;
                    }

                    await ctx.reply(fmt`${configEmoji("warn")} ${err.message}`, { ephemeral: true, followUp: true });
                    return true;
                }

                proposal.created = true;

                if (this.history.active !== null) {
                    await this.view.update(ctx, this.view.renderResult(this.history.active.result));
                }

                const reply = ReminderCommandUtil.formatReminderReply(reminder, reminder.nextAt);
                await ctx.reply(reply, { ephemeral: true, followUp: true });

                return true;
            });
        });
    }

    async _handleTrace(ctx) {
        const level = await getClient().permManager.maxLevel(ctx.interactionContext.user.id);

        if (!getClient().permManager.allowed(level, "mod")) {
            await ctx.reply(fmt`${configEmoji("warn")} Only moderators can view AI routing traces.`, {
                ephemeral: true
            });
            return true;
        }

        if (Util.empty(this.trace)) {
            await ctx.reply(fmt`${configEmoji("info")} No routing trace is available for this answer.`, {
                ephemeral: true
            });
            return true;
        }

        const header = fmt`${configEmoji("info")} AI routing trace (${this.trace.length} event${Util.s(this.trace)}):`,
            layout = AIReplyControls._formatTrace(this.trace);

        const reply = ReplyView.withEmbed(header, { description: layout }),
            inspected = getClient().replyDelivery.renderer.inspectEmbeds(reply);

        if (!inspected.oversized) {
            await ctx.reply(inspected.view, { ephemeral: true });
            return true;
        }

        const fileReply = new ReplyView([
            new ContentComponent(header),
            AttachmentComponent.fromText(layout.render(false), "ai-trace.txt")
        ]);

        await ctx.reply(fileReply, { ephemeral: true });
        return true;
    }

    async _requireOwner(ctx) {
        if (ctx.interactionContext.isViewOwner) {
            return true;
        }

        await ctx.reply(fmt`${configEmoji("warn")} Only the owner can use this control.`, { ephemeral: true });
        return false;
    }

    _createAskModal() {
        const input = new TextInputBuilder()
            .setCustomId(AIReplyControls.askField)
            .setLabel("Follow-up question")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);

        return new ModalBuilder()
            .setCustomId(this.view.buildCustomId(AIReplyControls.askModalAction))
            .setTitle("Ask a follow-up")
            .addComponents(new ActionRowBuilder().addComponents(input));
    }

    async _openAskModal(ctx) {
        if (!(await this._requireOwner(ctx))) {
            return true;
        }

        const session = ctx.interactionContext.session;

        if (session.hasPendingAction || session.operation !== null) {
            await ctx.reply(fmt`${configEmoji("info")} A follow-up is already running.`, { ephemeral: true });
            return true;
        }

        await ctx.showModal(this._createAskModal());
        return true;
    }

    async _submitAskModal(ctx) {
        if (!(await this._requireOwner(ctx))) {
            return true;
        }

        const question = ctx.interactionContext.interaction.fields.getTextInputValue(AIReplyControls.askField).trim();

        if (Util.empty(question)) {
            await ctx.reply(fmt`${configEmoji("warn")} Enter a question.`, { ephemeral: true });
            return true;
        }

        return await this._runFollowUp(ctx, { label: question, question, isCustom: true });
    }

    async _handleNavigation(ctx, action) {
        if (!(await this._requireOwner(ctx))) {
            return true;
        }

        const interactionContext = ctx.interactionContext,
            session = interactionContext.session;

        if (session.hasPendingAction || session.operation !== null) {
            await ctx.reply(fmt`${configEmoji("info")} A follow-up is already running.`, { ephemeral: true });
            return true;
        }

        return await interactionContext.runAction(async () => {
            let target = null;

            switch (action) {
                case AIReplyControls.backAction:
                    target = this.view.showingCancelled ? this.history.active : this.history.goBack();
                    break;
                case AIReplyControls.forwardAction:
                    target = this.history.goForward();
                    break;
                case AIReplyControls.siblingAction:
                    target = this.history.cycleSibling();
                    break;
            }

            if (target === null) {
                return false;
            }

            this.setActiveNode(target, session.message);
            await this.view.update(ctx, this.view.renderResult(target.result));

            return true;
        });
    }

    async _handleFollowUp(ctx, arg) {
        const idx = Util.parseInt(arg),
            followUp = this.followUps[idx];

        if (typeof followUp === "undefined") {
            return false;
        }

        return await this._runFollowUp(ctx, followUp);
    }

    async _runFollowUp(ctx, followUp) {
        if (getClient().checkComponent("managers", "aiManager", { throwErrors: false, altName: "AI" })) {
            await ctx.reply(fmt`${configEmoji("error")} AI is currently unavailable.`, { ephemeral: true });
            return true;
        }

        const interactionContext = ctx.interactionContext,
            session = interactionContext.session;

        return await ctx.runInteractionCommand(async () => {
            if (session.hasPendingAction || session.operation !== null) {
                await ctx.reply(fmt`${configEmoji("info")} A follow-up is already running.`, { ephemeral: true });
                return true;
            }

            return await interactionContext.runAction(() => this._answerFollowUp(ctx, followUp));
        });
    }

    async _answerFollowUp(ctx, followUp) {
        FunctionUtil.requireFunction(this.createReply, HandlerError, "Follow-up handler is unavailable");

        const nextReply = this.createReply(ctx, this.conversation, followUp, this.view);
        await nextReply.answerFollowUp();

        return true;
    }
}

export default AIReplyControls;
