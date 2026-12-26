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
import { isErrorCode } from "../../util/discord/ErrorCodes.js";

import HandlerError from "../../errors/HandlerError.js";

class AIReplyControls {
    static followUpAction = "followup";
    static traceAction = "trace";

    constructor(view, createReply = null) {
        this.view = view;
        this.createReply = createReply;

        this.followUps = [];
        this.conversation = null;
        this.trace = [];
    }

    get hasFollowUps() {
        return !Util.empty(this.followUps);
    }

    get hasTrace() {
        return Boolean(getConfig().ai.enableTrace) && !Util.empty(this.trace);
    }

    get hasActiveControls() {
        return this.hasFollowUps || this.hasTrace;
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

    renderRows(followUps = this.followUps, trace = this.trace) {
        const rows = [];

        if (!Util.empty(followUps)) {
            const buttons = followUps.map((_, i) => {
                const id = this.view.buildCustomId(AIReplyControls.followUpAction, { index: i });
                return new ButtonComponent({ id, label: String(i + 1) });
            });

            rows.push(new ControlRowComponent(buttons));
        }

        if (Boolean(getConfig().ai.enableTrace) && !Util.empty(trace)) {
            const traceId = this.view.buildCustomId(AIReplyControls.traceAction);
            rows.push(new ControlRowComponent([new ButtonComponent({ id: traceId, label: "Trace" })]));
        }

        return rows;
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (interaction.isModalSubmit()) {
            return false;
        }

        switch (componentId.action) {
            case AIReplyControls.followUpAction:
                return await this._handleFollowUp(ctx, componentId.params.get("index"));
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
                const view = new ReplyView(this.renderRows());
                await this._editButtons(session, view);
            }
        }

        return true;
    }
}

export default AIReplyControls;
