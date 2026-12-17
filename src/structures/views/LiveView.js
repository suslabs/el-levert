import { EmbedBuilder } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import CancelControl from "../components/CancelControl.js";
import ContentComponent from "../components/ContentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";
import RawReplyComponent from "../components/RawReplyComponent.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getConfig } from "../../LevertClient.js";

import { fmt, TextFormats, configEmoji, italic, userMention } from "../text/format.js";
import FormattedText from "../text/FormattedText.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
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
    static defaultErrorMessage = "An error occurred";
    static errorColor = 0xed4245;

    static getDescriptionLimit(embed) {
        const { author, footer } = DiscordUtil.getEmbedData(embed);

        const authorLength = DiscordUtil.escapeMassMentions(author.name).length,
            footerLength = DiscordUtil.escapeMassMentions(footer?.text ?? "").length;

        return Math.min(DiscordUtil.embedLimits.description, DiscordUtil.embedCharLimit - authorLength - footerLength);
    }

    static joinSections(...sections) {
        return sections
            .map(section => FormattedText.materialize(section, TextFormats.discord))
            .filter(Util.nonemptyString)
            .join("\n\n");
    }

    static fitText(text, limit, tail = "") {
        text = FormattedText.materialize(text ?? "", TextFormats.discord);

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
        text = FormattedText.materialize(text ?? "", TextFormats.discord);
        finishing = FormattedText.materialize(finishing ?? "", TextFormats.plain);

        const lines = [];

        if (!Util.empty(text)) {
            lines.push(Util.trimString(text, maxLength, null, { tight: true }));
        }

        if (!Util.empty(finishing)) {
            lines.push(italic(fmt`${finishing}...`).render(true));
        }

        return lines.join("\n");
    }

    static formatErrorText(err, fallback = LiveView.defaultErrorMessage) {
        const raw = typeof err === "string" ? err : err?.message,
            msg = Util.nonemptyString(raw) ? raw.trim() : fallback;

        const text = Util.capitalize(msg);
        return text.endsWith(".") ? text : `${text}.`;
    }

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        const interactionMode = options.interactionMode ?? InteractionModes.authorOnly;
        super({ ...options, interactionMode });

        const renderResult = typeof options.renderResult === "function" ? options.renderResult : this.renderResult;

        if (typeof renderResult !== "function") {
            throw new HandlerError("A live view must render its result");
        }

        const title = options.title ?? getConfig().botName,
            icon = options.icon ?? null,
            pingUser = options.pingUser ?? null;

        const initialPhase = options.initialPhase ?? LiveView.defaultPhase,
            statusEmoji = options.statusEmoji ?? LiveView.defaultEmoji,
            cancelMessage = options.cancelMessage ?? LiveView.defaultCancelMessage,
            errorColor = options.errorColor ?? LiveView.errorColor;

        this.title = title;
        this.icon = icon;
        this.pingUser = pingUser;

        this.initialPhase = initialPhase;
        this.statusEmoji = statusEmoji;
        this.cancelMessage = cancelMessage;
        this.errorColor = errorColor;

        this._onCancel = options.onCancel ?? null;
        this.cancelControl =
            options.cancel === false ? null : new CancelControl(ctx => this._handleCancel(ctx), options.cancel);

        this._childRenderInitial = this._resolveHook(options.renderInitial, this.renderInitial);
        this.renderInitial = this._renderInitial.bind(this);

        this._childRenderProgress = this._resolveHook(options.renderProgress, this.renderProgress);
        this.renderProgress = this._renderProgress.bind(this);

        this._childRenderResult = renderResult;
        this.renderResult = this._renderResult.bind(this);

        this._childRenderCancelled = this._resolveHook(options.renderCancelled, this.renderCancelled);
        this.renderCancelled = this._renderCancelled.bind(this);

        this._childRenderError = this._resolveHook(options.renderError, this.renderError);
        this.renderError = this._renderError.bind(this);

        this._childFormatError = this._resolveHook(options.formatError, this.formatError);
        this.formatError = this._formatError.bind(this);
    }

    get onCancel() {
        return this._onCancel;
    }

    setCancelHandler(onCancel) {
        this._onCancel = onCancel;
    }

    renderInitial() {
        return this.renderStatus({ phase: this.initialPhase, steps: [], text: "" });
    }

    renderProgress(progress) {
        return this.renderStatus(progress);
    }

    renderStatus(progress) {
        if (typeof progress === "string" || progress instanceof FormattedText) {
            progress = { phase: progress };
        } else {
            progress = ObjectUtil.guaranteeObject(progress);
        }

        const phase = FormattedText.materialize(progress.phase ?? this.initialPhase, TextFormats.plain),
            steps = progress.steps ?? [];

        const text = progress.text ?? "",
            finishing = progress.finishing ?? "";

        const statusText = LiveView.formatStatuses(phase, steps, this.statusEmoji).join("\n"),
            preview = LiveView.formatPreview(text, finishing);

        const title = FormattedText.materialize(this.title ?? "", TextFormats.plain),
            heading = Util.empty(phase) ? title : `${title} - ${phase}...`;

        const embed = this.createEmbed(heading);

        const limit = LiveView.getDescriptionLimit(embed);
        embed.setDescription(LiveView.fitText(LiveView.joinSections(statusText, preview), limit));

        const rows = this.cancelControl?.renderRows(this.session) ?? [];
        return this.createPayload([embed], rows);
    }

    renderCancelled() {
        const description = fmt`${configEmoji("error")} ${this.cancelMessage}`.render(true);

        const embed = this.createEmbed(this.title).setColor(this.errorColor).setDescription(description);

        return this.createPayload([embed]);
    }

    renderError(err) {
        const embed = this.createEmbed(this.title).setColor(this.errorColor);

        const limit = LiveView.getDescriptionLimit(embed),
            text = FormattedText.materialize(this.formatError(err) ?? "", TextFormats.discord);

        embed.setDescription(LiveView.fitText(text, limit));
        return this.createPayload([embed]);
    }

    formatError(err) {
        return fmt`${configEmoji("error")} ${LiveView.formatErrorText(err)}`.render(true);
    }

    async handleInteraction(ctx) {
        return (await this.cancelControl?.handleInteraction(ctx)) ?? false;
    }

    createEmbed(title) {
        const raw = FormattedText.materialize(title ?? "", TextFormats.plain),
            name = LiveView.fitText(raw, DiscordUtil.embedLimits.author);

        const author = this.icon === null ? { name } : { name, iconURL: this.icon };
        return new EmbedBuilder().setAuthor(author);
    }

    createPayload(embeds, parts = []) {
        embeds = ArrayUtil.guaranteeArray(embeds).filter(Boolean);
        parts = ArrayUtil.guaranteeArray(parts).filter(Boolean);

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

    _resolveHook(option, method) {
        return typeof option === "function" ? option : method;
    }

    _renderInitial(...args) {
        return ReplyView.compose(this._childRenderInitial.apply(this, args));
    }

    _renderProgress(progress, ...args) {
        return ReplyView.clear(this._childRenderProgress.call(this, progress, ...args));
    }

    _renderResult(result, ...args) {
        return ReplyView.clear(this._childRenderResult.call(this, result, ...args));
    }

    _renderCancelled(...args) {
        return ReplyView.clear(this._childRenderCancelled.apply(this, args));
    }

    _renderError(err, ...args) {
        return ReplyView.clear(this._childRenderError.call(this, err, ...args));
    }

    _formatError(err, ...args) {
        return this._childFormatError.call(this, err, ...args);
    }

    async _handleCancel(ctx) {
        if (typeof this._onCancel !== "function") {
            throw new HandlerError("This live view has no cancel handler");
        }

        return Boolean((await this._onCancel(ctx)) ?? true);
    }
}

export default LiveView;
