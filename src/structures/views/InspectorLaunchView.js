import { ButtonStyle } from "discord.js";

import InteractiveView from "./InteractiveView.js";
import ReplyView from "./ReplyView.js";
import ButtonComponent from "../components/ButtonComponent.js";
import ContentComponent from "../components/ContentComponent.js";
import ControlRowComponent from "../components/ControlRowComponent.js";
import ReplyResult from "../command/ReplyResult.js";

import InteractionModes from "../interaction/InteractionModes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../text/format.js";

import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import FunctionUtil from "../../util/misc/FunctionUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";
import getInspectorAttachOutput from "../../util/vm/getInspectorAttachOutput.js";

import HandlerError from "../../errors/HandlerError.js";

class InspectorLaunchView extends InteractiveView {
    static customIdPrefix = "inspector";
    static startAction = "start";
    static terminateAction = "terminate";

    constructor(options) {
        options = ObjectUtil.guaranteeObject(options);

        super({
            interactionMode: InteractionModes.authorOnly,
            timeout: options.timeout
        });

        this.label = options.label ?? "inspector session";

        this._run = FunctionUtil.requireFunction(
            options.run,
            HandlerError,
            "An inspector launch view requires a run callback"
        );
        this._formatResult = FunctionUtil.guaranteeFunction(options.formatResult, null);
        this._formatError = FunctionUtil.guaranteeFunction(options.formatError, null);
    }

    async send(ctx) {
        return await this.publish(ctx, () => this._renderIdle());
    }

    async handleInteraction(ctx) {
        const { componentId, interaction } = ctx.interactionContext;

        if (interaction.isModalSubmit() || componentId.prefix !== this.prefix) {
            return false;
        }

        switch (componentId.action) {
            case InspectorLaunchView.startAction:
                return await ctx.runInteractionCommand(() => this._handleStart(ctx));
            case InspectorLaunchView.terminateAction:
                return await ctx.runInteractionCancellation(() => true);
            default:
                return false;
        }
    }

    static _getErrorDetails(err) {
        return {
            name: err?.name,
            status: err?.status,
            code: err?.code
        };
    }

    _renderIdle() {
        const prompt = fmt`${configEmoji("info")} Ready to start ${this.label}. Click ${bold("Start")} to launch the inspector session.`;

        const button = new ButtonComponent({
            id: this.buildCustomId(InspectorLaunchView.startAction),
            label: "Start",
            style: ButtonStyle.Success
        });

        return new ReplyView([new ContentComponent(prompt), new ControlRowComponent([button])]);
    }

    async _handleStart(ctx) {
        const session = this.session;

        if (session === null || !session.active || session.operation !== null) {
            await ctx.reply(fmt`${configEmoji("warn")} This interaction has expired.`, { ephemeral: true });
            return false;
        }

        const operation = ctx.operation;
        session.bindOperation(operation);
        ctx.disableTimeout();

        if (!(await this._deferStart(ctx, session))) {
            return false;
        }

        if (!(await this._showRunning(ctx, session, operation))) {
            return true;
        }

        const run = await this._executeRun(ctx, operation);
        await this._finalize(ctx, session, run);

        return true;
    }

    async _deferStart(ctx, session) {
        try {
            await ctx.deferReply({ ephemeral: true });
            return true;
        } catch (err) {
            session.releaseOperation();
            getLogger().error(
                "Failed to defer inspector launch interaction:",
                InspectorLaunchView._getErrorDetails(err)
            );

            return false;
        }
    }

    async _showRunning(ctx, session, operation) {
        if (session.message === null) {
            this.closeSession();
            getLogger().debug("Inspector launch message is missing.");
            await this._replyStartFailure(ctx);

            return false;
        }

        try {
            await getClient().replyDelivery.editMessage(session, this._renderRunning(operation));
            return true;
        } catch (err) {
            this.closeSession();
            getLogger().debug(
                "Could not update inspector launch message before start:",
                InspectorLaunchView._getErrorDetails(err)
            );

            await this._replyStartFailure(ctx);

            return false;
        }
    }

    async _replyStartFailure(ctx) {
        const msg = fmt`${configEmoji("error")} Could not start ${this.label}: the launch message could not be updated.`;

        try {
            await ctx.reply(msg, { ephemeral: true });
        } catch (err) {
            getLogger().debug(
                "Could not send pre-start inspector failure reply:",
                InspectorLaunchView._getErrorDetails(err)
            );
        }
    }

    _renderRunning(operation) {
        const status = fmt`${configEmoji("waiting")} Running ${this.label}...`;

        const button = new ButtonComponent({
            id: this.buildCustomId(InspectorLaunchView.terminateAction, { scope: operation.id }),
            label: "Terminate",
            style: ButtonStyle.Danger
        });

        return ReplyView.clear(new ContentComponent(status), new ControlRowComponent([button]));
    }

    async _executeRun(ctx, operation) {
        const signal = operation.signal;

        let attachState = "none";

        let failed = false;

        let out = null,
            runErr = null;

        const onInspectorReady = async info => {
            attachState = "sent";

            try {
                await ctx.reply(getInspectorAttachOutput(info), { ephemeral: true });
            } catch (err) {
                attachState = "failed";
                getLogger().error(
                    "Failed to deliver inspector attach link:",
                    InspectorLaunchView._getErrorDetails(err)
                );

                operation.abort();
                throw err;
            }
        };

        try {
            if (!signal.aborted) {
                out = await this._run({ ctx, signal, onInspectorReady });
            }
        } catch (err) {
            failed = true;
            runErr = err;
        } finally {
            operation.closeCancellation();
        }

        return {
            attachState,
            terminated: signal.aborted,
            failed,
            out,
            runErr
        };
    }

    async _finalize(ctx, session, run) {
        let result;

        try {
            result = await this._resolveTerminalResult(run);
        } catch (err) {
            result = ReplyResult.from(this._formatDefaultError(err));
        } finally {
            this.closeSession();
        }

        try {
            await getClient().replyDelivery.editMessage(session, ReplyView.clear(result.data), result.options);
        } catch (err) {
            if (!isErrorCode("messageInaccessible", err)) {
                getLogger().error(
                    "Failed to finalize inspector launch message:",
                    InspectorLaunchView._getErrorDetails(err)
                );
            }
        }

        let redacted;

        switch (run.attachState) {
            case "failed":
                redacted = fmt`${configEmoji("error")} Failed to deliver the inspector attach link. Session closed.`;
                break;
            case "sent":
                redacted = fmt`${configEmoji("info")} Inspector session closed. Attach link revoked.`;
                break;
            default:
                redacted = fmt`${configEmoji("info")} Inspector session closed before an attach link was issued.`;
                break;
        }

        try {
            await ctx.edit(redacted);
        } catch (err) {
            getLogger().debug("Could not redact inspector attach reply:", InspectorLaunchView._getErrorDetails(err));
        }
    }

    async _resolveTerminalResult(run) {
        if (run.attachState === "failed") {
            return ReplyResult.from(
                fmt`${configEmoji("error")} Cancelled ${this.label} because the inspector attach link could not be delivered.`
            );
        }

        if (run.terminated) {
            return ReplyResult.from(fmt`${configEmoji("info")} Terminated ${this.label}.`);
        }

        if (run.failed) {
            const errOut =
                this._formatError === null ? this._formatDefaultError(run.runErr) : this._formatError(run.runErr);
            return ReplyResult.from(errOut);
        }

        if (this._formatResult === null) {
            return new ReplyResult(run.out, { useConfigLimits: true });
        } else {
            return ReplyResult.from(await this._formatResult(run.out));
        }
    }

    _formatDefaultError(err) {
        const header = fmt`${configEmoji("error")} Encountered exception while executing ${this.label}:`;

        return DiscordUtil.formatErrorEmbed(header, err, {
            charLimit: getConfig().errorCharLimit
        });
    }
}

export default InspectorLaunchView;
