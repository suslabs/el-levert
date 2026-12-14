import { EmbedBuilder } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import AIAnswerParser from "../../ai/AIAnswerParser.js";

import AIReplyControls from "../components/AIReplyControls.js";
import AttachmentComponent from "../components/AttachmentComponent.js";
import ContentComponent from "../components/ContentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";
import RawReplyComponent from "../components/RawReplyComponent.js";

import AIPhases from "../ai/AIPhases.js";
import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import {
    fmt,
    TextFormats,
    bold,
    configEmoji,
    italic,
    join,
    list,
    rich,
    shortDuration,
    userMention
} from "../text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import { httpStatusCodes, isServerErrorStatus } from "../../util/misc/HttpStatusCodes.js";

const httpUrlRegex = /^https?:\/\//i;

class AIReplyView extends InteractiveView {
    static customIdPrefix = "ai";
    static thinkingEmoji = "💭";
    static finishingStatus = "Finishing response";

    static answerColor = 0x75fa4c;
    static errorColor = 0xed4245;

    static maxStatusLines = 5;
    static maxPreviewLength = 200;

    static answerFilename = "answer.md";
    static expertLabel = "Expert mode";

    static isExpertAnswer(msg) {
        return Util.first(msg.embeds)?.footer?.text?.includes(AIReplyView.expertLabel) ?? false;
    }

    static getAnswerText(msg) {
        return Util.first(msg.embeds)?.description ?? msg.content;
    }

    constructor(reply, renderer, pingUser = null) {
        super({ interactionMode: InteractionModes.authorOnly });

        const config = getConfig().ai;

        this.name = config.name;
        this.icon = config.icon ?? getClient().client.user.displayAvatarURL();

        this.pingUser = pingUser;

        this.renderer = renderer;
        this.controls = new AIReplyControls(this, reply);
    }

    get hasFollowUps() {
        return this.controls.hasFollowUps;
    }

    setFollowUps(questions, conversation) {
        this.controls.setFollowUps(questions, conversation);
    }

    async handleInteraction(ctx) {
        return await this.controls.handleInteraction(ctx);
    }

    renderThinking() {
        return this._renderStatus(AIPhases.thinking, [], "", false);
    }

    renderProgress(session) {
        return this._renderStatus(session.phase, session.steps, session.text, session.finishing);
    }

    renderResult(result) {
        const answer = result.answer.trim();

        const embed = this._createEmbed(this.name)
            .setColor(AIReplyView.answerColor)
            .setFooter({
                text: AIReplyView._fitText(AIReplyView._formatFooter(result), DiscordUtil.embedLimits.footer)
            });

        const limit = AIReplyView._getDescriptionLimit(embed),
            tailLimit = Math.max(0, limit - Math.min(answer.length, AIReplyView.maxPreviewLength) - 2);

        const sources = result.sources.map(source => rich(TextFormats.discord, source));
        const { extras, omittedSources } = AIReplyView._formatExtras(result.followUps, sources, tailLimit);

        const preview = AIReplyView._fitText(answer, limit, extras);

        embed.setDescription(AIReplyView._joinSections(preview, extras));

        const needsAttachment = preview !== answer || omittedSources,
            fullAnswer = omittedSources
                ? AIReplyView._joinSections(answer, AIReplyView._formatList("Sources:", sources))
                : answer;

        const attachments = AIReplyView._createFiles(
            result.files,
            needsAttachment ? fullAnswer : null,
            this.renderer.getLimits().upload
        );

        const rows = this.controls.renderFollowUpRow(result.followUps);

        const embeds = AIReplyView._addImages(embed, result.images);

        return this._createPayload(embeds, [...attachments, ...rows]);
    }

    renderCooldown(waitTime) {
        return fmt`${configEmoji("clock")} You are asking too fast. Please slow down! (${bold(shortDuration(waitTime))})`;
    }

    renderCancelled() {
        const embed = this._createEmbed(this.name).setColor(AIReplyView.errorColor);
        const description = fmt`${configEmoji("error")} Thinking cancelled.`;

        return this._createPayload([{ ...embed.data, description }]);
    }

    renderError(err) {
        const embed = this._createEmbed(this.name).setColor(AIReplyView.errorColor);

        const limit = AIReplyView._getDescriptionLimit(embed);
        embed.setDescription(AIReplyView._fitText(AIReplyView._formatError(err), limit));

        return this._createPayload([embed]);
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

    static _getDescriptionLimit(embed) {
        const { author, footer } = DiscordUtil.getEmbedData(embed),
            authorLength = DiscordUtil.escapeMassMentions(author.name).length,
            footerLength = DiscordUtil.escapeMassMentions(footer?.text ?? "").length;

        return Math.min(DiscordUtil.embedLimits.description, DiscordUtil.embedCharLimit - authorLength - footerLength);
    }

    static _joinSections(...sections) {
        return sections.filter(Util.nonemptyString).join("\n\n");
    }

    static _formatList(header, items, limit) {
        if (Util.empty(items)) {
            return "";
        }

        return fmt`${header}\n${list(items, { ordered: true })}`.render(true, limit);
    }

    static _fitText(text, limit, tail = "") {
        let fitted = text;

        for (;;) {
            const length = DiscordUtil.escapeMassMentions(AIReplyView._joinSections(fitted, tail)).length,
                excess = length - limit;

            if (excess <= 0 || Util.empty(fitted)) {
                return fitted;
            }

            const available = fitted.length - excess;
            fitted = available < 3 ? "" : Util.trimString(text, available, null, { tight: true });
        }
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

        const lines = [];
        const tailLength = DiscordUtil.escapeMassMentions(followUps).length;

        let length = tailLength;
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
            extras: AIReplyView._joinSections(sourceText, followUps),
            omittedSources: lines.length < sources.length
        };
    }

    static _formatStatus(emoji, status) {
        return fmt(true)`${emoji} ${italic(fmt`${status}...`)}`;
    }

    static _formatRetry(retryIn) {
        if (retryIn <= 0) {
            return "Try again in a minute.";
        }

        return fmt`Try again in ${bold(shortDuration(retryIn))}.`;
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

    static _getErrorHint(ref) {
        if (ref.status === httpStatusCodes.UNAUTHORIZED || ref.status === httpStatusCodes.FORBIDDEN) {
            return "The bot's AI API key was rejected.";
        } else if (typeof ref.retryIn === "number") {
            return fmt`${AIReplyView._getUnavailableReason(ref.status)} ${AIReplyView._formatRetry(ref.retryIn)}`;
        } else {
            return "";
        }
    }

    static _formatError(err) {
        const hint = AIReplyView._getErrorHint(err.ref ?? {});
        const header = fmt`${configEmoji("error")} ${Util.capitalize(err.message)}.`;
        return join(hint ? [header, hint] : [header], "\n").render(true);
    }

    static _formatStatuses(phase, steps) {
        if (Util.empty(steps)) {
            return [AIReplyView._formatStatus(AIReplyView.thinkingEmoji, phase)];
        }

        return steps.map(step => AIReplyView._formatStatus(step.emoji, step.status));
    }

    static _formatPreview(text, finishing) {
        const preview = AIAnswerParser.getPreview(text).trim();

        const lines = [];

        if (!Util.empty(preview)) {
            lines.push(Util.trimString(preview, AIReplyView.maxPreviewLength, null, { tight: true }));
        }

        if (finishing) {
            lines.push(italic(fmt`${AIReplyView.finishingStatus}...`).render(true));
        }

        return lines.join("\n");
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

    _createPayload(embeds, parts = []) {
        const meta = { components: [], attachments: [] };

        const content = this.pingUser === null ? "" : userMention(this.pingUser);

        if (this.pingUser !== null) {
            meta.pings = [this.pingUser];
        }

        return new ReplyView([
            new RawReplyComponent(meta),
            new ContentComponent(content),
            ...embeds.map(embed => new EmbedComponent(embed)),
            ...parts
        ]);
    }

    _createEmbed(title) {
        const name = AIReplyView._fitText(title, DiscordUtil.embedLimits.author);
        return new EmbedBuilder().setAuthor({ name, iconURL: this.icon });
    }

    _renderStatus(phase, steps, text, finishing) {
        const statusText = AIReplyView._formatStatuses(phase, steps).slice(-AIReplyView.maxStatusLines).join("\n"),
            preview = AIReplyView._formatPreview(text, finishing);

        const embed = this._createEmbed(`${this.name} - ${phase}...`);

        const limit = AIReplyView._getDescriptionLimit(embed);
        embed.setDescription(AIReplyView._fitText(AIReplyView._joinSections(statusText, preview), limit));

        const rows = this.session.operation?.canCancel ? [this.controls.renderCancelRow()] : [];
        return this._createPayload([embed], rows);
    }
}

export default AIReplyView;
