import { EmbedBuilder } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import CancelControl from "../components/CancelControl.js";
import ContentComponent from "../components/ContentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";
import RawReplyComponent from "../components/RawReplyComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getConfig } from "../../LevertClient.js";

import { fmt, configEmoji, italic, userMention } from "../text/format.js";
import FormattedText from "../text/FormattedText.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

import HandlerError from "../../errors/HandlerError.js";

class LiveView extends InteractiveView {
    static customIdPrefix = "live";
    static routePrefixes = new Set([CancelControl.customIdPrefix]);

    static maxStatusLines = 5;
    static maxPreviewLength = 200;

    static defaultEmoji = "⏳";
    static defaultPhase = "Running";
    static defaultCancelMessage = "Cancelled.";
    static errorColor = 0xed4245;

    static getDescriptionLimit(embed) {
        const { author, footer } = DiscordUtil.getEmbedData(embed);

        const authorLength = DiscordUtil.escapeMassMentions(author.name).length,
            footerLength = DiscordUtil.escapeMassMentions(footer?.text ?? "").length;

        return Math.min(DiscordUtil.embedLimits.description, DiscordUtil.embedCharLimit - authorLength - footerLength);
    }

    static joinSections(...sections) {
        return sections.filter(Util.nonemptyString).join("\n\n");
    }

    static fitText(text, limit, tail = "") {
        let fitted = text;

        for (;;) {
            const length = DiscordUtil.escapeMassMentions(LiveView.joinSections(fitted, tail)).length,
                excess = length - limit;

            if (excess <= 0 || Util.empty(fitted)) {
                return fitted;
            }

            const available = fitted.length - excess;
            fitted = available < 3 ? "" : Util.trimString(text, available, null, { tight: true });
        }
    }

    static formatStatus(emoji, status) {
        return fmt(true)`${emoji} ${italic(fmt`${status}...`)}`;
    }

    static formatStatuses(phase, steps, emoji = LiveView.defaultEmoji, maxLines = LiveView.maxStatusLines) {
        if (Util.empty(steps)) {
            return [LiveView.formatStatus(emoji, phase)];
        }

        return steps.slice(-maxLines).map(step => LiveView.formatStatus(step.emoji, step.status));
    }

    static formatPreview(text, finishing = "", maxLength = LiveView.maxPreviewLength) {
        const lines = [];

        if (!Util.empty(text)) {
            lines.push(Util.trimString(text, maxLength, null, { tight: true }));
        }

        if (!Util.empty(finishing)) {
            lines.push(italic(fmt`${finishing}...`).render(true));
        }

        return lines.join("\n");
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const interactionMode = options.interactionMode ?? InteractionModes.authorOnly;
        super({ ...options, interactionMode });

        const title = options.title ?? getConfig().botName,
            icon = options.icon ?? null,
            pingUser = options.pingUser ?? null;

        const initialPhase = options.initialPhase ?? LiveView.defaultPhase,
            statusEmoji = options.statusEmoji ?? LiveView.defaultEmoji,
            cancelMessage = options.cancelMessage ?? LiveView.defaultCancelMessage,
            errorColor = options.errorColor ?? LiveView.errorColor;

        const onCancel = options.onCancel ?? null,
            renderResult = options.renderResult ?? null,
            formatError = options.formatError ?? null;

        this.title = title;
        this.icon = icon;
        this.pingUser = pingUser;

        this.initialPhase = initialPhase;
        this.statusEmoji = statusEmoji;
        this.cancelMessage = cancelMessage;
        this.errorColor = errorColor;

        this._onCancel = onCancel;
        this._renderResultOption = renderResult;
        this._formatErrorOption = formatError;

        this.cancelControl = new CancelControl(ctx => this._handleCancel(ctx), options.cancel);
    }

    setCancelHandler(onCancel) {
        this._onCancel = onCancel;
    }

    renderInitial() {
        return this.renderProgress({ phase: this.initialPhase, steps: [], text: "" });
    }

    renderProgress(progress) {
        if (typeof progress === "string" || progress instanceof FormattedText) {
            progress = { phase: progress };
        } else {
            progress = ObjectUtil.guaranteeObject(progress);
        }

        const phase = progress.phase ?? this.initialPhase,
            steps = progress.steps ?? [];

        const text = progress.text ?? "",
            finishing = progress.finishing ?? "";

        const statusText = LiveView.formatStatuses(phase, steps, this.statusEmoji).join("\n"),
            preview = LiveView.formatPreview(text, finishing);

        const embed = this.createEmbed(`${this.title} - ${phase}...`);

        const limit = LiveView.getDescriptionLimit(embed);
        embed.setDescription(LiveView.fitText(LiveView.joinSections(statusText, preview), limit));

        const rows = this.cancelControl.renderRows(this.session);
        return this.createPayload([embed], rows);
    }

    renderResult(result) {
        if (typeof this._renderResultOption === "function") {
            return this._renderResultOption(result);
        }

        throw new HandlerError("A live view must render its result");
    }

    renderCancelled() {
        const description = fmt`${configEmoji("error")} ${this.cancelMessage}`.render(true);

        const embed = this.createEmbed(this.title).setColor(this.errorColor).setDescription(description);

        return this.createPayload([embed]);
    }

    renderError(err) {
        const embed = this.createEmbed(this.title).setColor(this.errorColor);

        const limit = LiveView.getDescriptionLimit(embed);
        embed.setDescription(LiveView.fitText(this._formatError(err), limit));

        return this.createPayload([embed]);
    }

    async handleInteraction(ctx) {
        return await this.cancelControl.handleInteraction(ctx);
    }

    createEmbed(title) {
        const name = LiveView.fitText(title, DiscordUtil.embedLimits.author);

        const author = this.icon === null ? { name } : { name, iconURL: this.icon };
        return new EmbedBuilder().setAuthor(author);
    }

    createPayload(embeds, parts = []) {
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

    _formatError(err) {
        if (typeof this._formatErrorOption === "function") {
            return this._formatErrorOption(err);
        }

        return fmt`${configEmoji("error")} ${Util.capitalize(err.message)}.`.render(true);
    }

    async _handleCancel(ctx) {
        if (typeof this._onCancel !== "function") {
            throw new HandlerError("This live view has no cancel handler");
        }

        return Boolean((await this._onCancel(ctx)) ?? true);
    }
}

export default LiveView;
