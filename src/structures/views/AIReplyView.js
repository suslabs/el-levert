import { ButtonStyle, EmbedBuilder } from "discord.js";

import LiveView from "./LiveView.js";
import AIAnswerParser from "../../ai/AIAnswerParser.js";
import AIReplyControls from "../components/AIReplyControls.js";
import AttachmentComponent from "../components/AttachmentComponent.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";

import AIPhases from "../ai/AIPhases.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, TextFormats, bold, configEmoji, italic, join, list, rich, shortDuration } from "../text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import { httpStatusCodes, isServerErrorStatus } from "../../util/misc/HttpStatusCodes.js";

const httpUrlRegex = /^https?:\/\//i;

class AIReplyView extends LiveView {
    static customIdPrefix = "ai";
    static routePrefixes = LiveView.routePrefixes;

    static thinkingEmoji = "💭";
    static finishingStatus = "Finishing response";
    static wrappingUpStatus = "Wrapping up with what I found";
    static cancelMessage = "Thinking cancelled.";

    static answerNowAction = "answer-now";

    static answerColor = 0x75fa4c;

    static answerFilename = "answer.md";
    static expertLabel = "Expert mode";
    static selectedFollowUpLabel = "Follow-up selected:";
    static customFollowUpLabel = "Follow-up:";
    static filesOmittedNote = "*Attached files from this earlier answer were dropped from history.*";

    static isExpertAnswer(msg) {
        return Util.first(msg.embeds)?.footer?.text?.includes(AIReplyView.expertLabel) ?? false;
    }

    static getAnswerText(msg) {
        return Util.first(msg.embeds)?.description ?? msg.content;
    }

    constructor(renderer, options) {
        options = ObjectUtil.guaranteeObject(options);

        const config = getConfig().ai,
            icon = config.icon ?? getClient().client.user.displayAvatarURL();

        super({
            title: config.name,
            icon,
            pingUser: options.pingUser ?? null,
            initialPhase: AIPhases.thinking,
            statusEmoji: AIReplyView.thinkingEmoji,
            cancelMessage: AIReplyView.cancelMessage,
            ...options
        });

        this.renderer = renderer;
        this.followUpHeader = AIReplyView._formatSelectedFollowUp(options.followUp);
        this.filesOmitted = false;
        this.showingCancelled = false;

        this.controls = new AIReplyControls(this, options.createReply ?? null);

        this._onAnswerNow = options.onAnswerNow ?? null;
        this._canAnswerNow = false;
        this._answerNowRequested = false;
        this._finishing = false;
    }

    get hasFollowUps() {
        return this.controls.hasFollowUps;
    }

    get canAnswerNow() {
        return this._canAnswerNow;
    }

    setNode(node) {
        this.followUpHeader = AIReplyView._formatSelectedFollowUp(node.followUp);
        this.filesOmitted = node.filesOmitted === true;
        this.showingCancelled = false;
    }

    setFollowUps(followUps, conversation) {
        this.controls.setFollowUps(followUps, conversation);
    }

    setTrace(trace) {
        this.controls.setTrace(trace);
    }

    setAnswerNowHandler(onAnswerNow) {
        this._onAnswerNow = onAnswerNow;
    }

    async handleInteraction(ctx) {
        if (await super.handleInteraction(ctx)) {
            return true;
        }

        const { componentId, interaction } = ctx.interactionContext;

        if (
            !interaction.isModalSubmit() &&
            componentId.prefix === this.prefix &&
            componentId.action === AIReplyView.answerNowAction
        ) {
            return await ctx.runInteractionOperation(() => this._handleAnswerNow(ctx));
        }

        return await this.controls.handleInteraction(ctx);
    }

    renderInitial() {
        this._canAnswerNow = false;
        this._answerNowRequested = false;
        this._finishing = false;
        this.showingCancelled = false;

        return super.renderInitial();
    }

    renderProgress(session) {
        this._finishing = session.finishing === true;
        this._canAnswerNow = session.canAnswerNow === true;

        if (session.answerNowRequested) {
            this._answerNowRequested = true;
        }

        const preview = AIAnswerParser.getPreview(session.text);

        let finishing = "";

        if (session.finishing) {
            finishing = AIReplyView.finishingStatus;
        } else if (this._answerNowRequested) {
            finishing = AIReplyView.wrappingUpStatus;
        }

        return super.renderProgress({
            phase: session.phase,
            steps: session.steps,
            text: AIReplyView._stripEmbeddedImages(preview, session.images).trim(),
            finishing
        });
    }

    renderActiveControls(session) {
        const cancelRow = this.cancelControl?.renderRow(session) ?? null;

        if (cancelRow === null) {
            return [];
        }

        if (this._onAnswerNow === null || !this._canAnswerNow || this._answerNowRequested || this._finishing) {
            return [cancelRow];
        }

        const answerNow = new ButtonComponent({
            id: this.buildCustomId(AIReplyView.answerNowAction, { scope: session.operation.id }),
            label: "Answer now",
            style: ButtonStyle.Primary
        });

        return [new ControlRowComponent([answerNow, ...cancelRow.buttons])];
    }

    renderCancelled() {
        this.showingCancelled = true;

        const description = fmt`${configEmoji("error")} ${this.cancelMessage}`.render(true),
            embed = this.createEmbed(this.title).setColor(this.errorColor).setDescription(description);

        return this.createPayload([embed], this.controls.renderCancelledRows());
    }

    renderResult(result) {
        this.showingCancelled = false;

        const answer = AIReplyView._stripEmbeddedImages(result.answer, result.images).trim();

        const embed = this.createEmbed(this.title)
            .setColor(AIReplyView.answerColor)
            .setFooter({
                text: LiveView.fitText(AIReplyView._formatFooter(result), DiscordUtil.embedLimits.footer)
            });

        const header = this.followUpHeader,
            headerLength = Util.empty(header) ? 0 : DiscordUtil.escapeMassMentions(header).length + 2;

        const limit = LiveView.getDescriptionLimit(embed),
            bodyLimit = Math.max(0, limit - headerLength),
            tailLimit = Math.max(0, bodyLimit - Math.min(answer.length, LiveView.maxPreviewLength) - 2);

        const sources = result.sources.map(source => rich(TextFormats.discord, source)),
            { extras: baseExtras, omittedSources } = AIReplyView._formatExtras(result.followUps, sources, tailLimit);

        const extras = this.filesOmitted ? LiveView.joinSections(baseExtras, AIReplyView.filesOmittedNote) : baseExtras;

        const preview = LiveView.fitText(answer, bodyLimit, extras),
            description = LiveView.joinSections(header, preview, extras);

        if (Util.nonemptyString(description)) {
            embed.setDescription(description);
        }

        const needsAttachment = preview !== answer || omittedSources,
            fullAnswer = omittedSources
                ? LiveView.joinSections(answer, AIReplyView._formatList("Sources:", sources))
                : answer;

        const attachments = AIReplyView._createFiles(
            result.files,
            needsAttachment ? fullAnswer : null,
            this.renderer.getLimits().upload
        );

        const rows = this.controls.renderRows(result.followUps, result.trace, result.reminders),
            embeds = AIReplyView._addImages(embed, result.images);

        return this.createPayload(embeds, [...attachments, ...rows]);
    }

    renderCooldown(waitTime) {
        return fmt`${configEmoji("clock")} You are asking too fast. Please slow down! (${bold(shortDuration(waitTime))})`;
    }

    formatError(err) {
        const hint = AIReplyView._getErrorHint(err?.ref ?? {}),
            header = fmt`${configEmoji("error")} ${LiveView.formatErrorText(err)}`;

        return join(hint ? [header, hint] : [header], "\n").render(true);
    }

    static _attachmentLineRegex =
        /^ {0,3}(?:(`{3,}|~{3,})([^\r\n]*)|!\[[^\]\r\n]*\]\(attachment:(?:\/\/)?([^\s)]+)\)[ \t]*)\r?(?:\n|$)/gm;

    static _formatSelectedFollowUp(followUp) {
        const label = followUp?.label;

        if (label == null || (typeof label === "string" && Util.empty(label.trim()))) {
            return "";
        }

        if (followUp.isCustom === true) {
            const text = typeof label === "string" ? Util.trimString(label.trim(), 200) : label;
            return fmt`${italic(AIReplyView.customFollowUpLabel)} ${text}`.render(true);
        }

        return fmt`${italic(AIReplyView.selectedFollowUpLabel)} ${label}`.render(true);
    }

    static _stripEmbeddedImages(text, images) {
        if (Util.empty(images)) {
            return text;
        }

        let openFence;

        return text.replace(AIReplyView._attachmentLineRegex, (line, fence, rest, name) => {
            if (typeof fence !== "undefined") {
                if (typeof openFence === "undefined") {
                    openFence = fence;
                } else if (fence.startsWith(openFence) && Util.empty(rest.trim())) {
                    openFence = undefined;
                }

                return line;
            }

            if (typeof openFence !== "undefined" || !images.includes(`attachment://${name}`)) {
                return line;
            }

            return "";
        });
    }

    static _formatFooter(result) {
        const usage = [`${Util.formatNumber(result.tokens)} tok`];

        if (result.reasoning > 0) {
            usage.push(`${Util.formatNumber(result.reasoning)} reasoning`);
        }

        const seconds = Util.round(result.elapsed * Util.durationSeconds.milli, 1),
            parts = [usage.join(", "), `${seconds}s`];

        if (!Util.empty(result.models)) {
            parts.unshift(`Models: ${result.models.join(", ")}`);
        }

        if (result.expert) {
            parts.push(AIReplyView.expertLabel);
        }

        return parts.join(" | ");
    }

    static _formatList(header, items, limit) {
        if (Util.empty(items)) {
            return "";
        }

        return fmt`${header}\n${list(items, { ordered: true })}`.render(true, limit);
    }

    static _formatExtras(items, sources, limit) {
        const followUps =
            limit < 3
                ? ""
                : AIReplyView._formatList(
                      "Follow-ups:",
                      items.map(item => item.label),
                      limit
                  );

        let lines = [],
            length = DiscordUtil.escapeMassMentions(followUps).length;

        for (const source of sources) {
            const line = list([source], { ordered: true, start: lines.length + 1 }).render(true);

            let cost = DiscordUtil.escapeMassMentions(line).length + 1;
            if (Util.empty(lines)) {
                cost += "Sources:".length + (Util.empty(followUps) ? 0 : 2);
            }

            if (length + cost <= limit) {
                lines.push(line);
                length += cost;
            }
        }

        const sourceText = Util.empty(lines) ? "" : "Sources:\n" + lines.join("\n");
        return {
            extras: LiveView.joinSections(sourceText, followUps),
            omittedSources: lines.length < sources.length
        };
    }

    static _createFiles(files, fullAnswer, limit) {
        const attachments = files.map(({ content, name }) =>
            typeof content === "string"
                ? AttachmentComponent.fromText(content, name)
                : new AttachmentComponent(content, name)
        );

        if (fullAnswer !== null && attachments.length < DiscordUtil.msgFileLimit) {
            const used = attachments.reduce((bytes, file) => bytes + file.source.byteLength, 0);

            if (limit <= 0 || used + Util.getByteLength(fullAnswer) <= limit) {
                const names = new Set(attachments.map(file => file.name));

                let name = AIReplyView.answerFilename;

                for (let i = 2; names.has(name); i++) {
                    name = AIReplyView.answerFilename.replace(".md", `-${i}.md`);
                }

                attachments.push(AttachmentComponent.fromText(fullAnswer, name));
            }
        }

        return attachments;
    }

    static _addImages(embed, images) {
        if (Util.empty(images)) {
            return [embed];
        }

        const [first, ...rest] = images,
            hasExternalUrl = httpUrlRegex.test(first);

        if (hasExternalUrl) {
            embed.setURL(first);
        }

        embed.setImage(first);

        return [
            embed,
            ...rest.map(url => {
                const extra = new EmbedBuilder().setImage(url);
                return hasExternalUrl ? extra.setURL(first) : extra;
            })
        ];
    }

    static _getUnavailableReason(status) {
        if (status === httpStatusCodes.TOO_MANY_REQUESTS) {
            return "The AI usage limits are used up for now.";
        } else if (status === httpStatusCodes.PAYMENT_REQUIRED) {
            return "The AI provider reports a billing or credit limit.";
        } else if (isServerErrorStatus(status)) {
            return "The AI models are overloaded right now.";
        } else {
            return "Every model is busy right now.";
        }
    }

    static _formatRetry(retryIn) {
        if (retryIn <= 0) {
            return "Try again in a minute.";
        }

        return fmt`Try again in ${bold(shortDuration(retryIn))}.`;
    }

    static _getErrorHint(ref) {
        if (ref.status === httpStatusCodes.UNAUTHORIZED || ref.status === httpStatusCodes.FORBIDDEN) {
            return "The bot's AI API key was rejected.";
        } else if (typeof ref.retryIn === "number") {
            return fmt`${AIReplyView._getUnavailableReason(ref.status)} ${AIReplyView._formatRetry(ref.retryIn)}`;
        } else {
            return "";
        }
    }

    async _handleAnswerNow(ctx) {
        if (typeof this._onAnswerNow !== "function") {
            return false;
        }

        if (await this._onAnswerNow(ctx)) {
            this._answerNowRequested = true;
        }

        return true;
    }
}

export default AIReplyView;
