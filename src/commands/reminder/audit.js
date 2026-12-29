import ReminderRevisionManager from "../../managers/database/revision/ReminderRevisionManager.js";

import Paginator from "../../structures/components/Paginator.js";
import ReminderAuditView from "../../structures/views/ReminderAuditView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import RevisionOperationTypes from "../../structures/revision/RevisionOperationTypes.js";

import { getClient, getConfig, getLogger } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import DateUtil from "../../util/date/DateUtil.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";
import { isErrorCode } from "../../util/discord/ErrorCodes.js";

function parseId(text) {
    if (!/^\d+$/.test(text)) {
        return null;
    }

    const id = RevisionAuditUtil.parseRevisionId(text);
    return Number.isSafeInteger(id) ? id : null;
}

function parseUser(text) {
    const id = DiscordUtil.parseUserId(text);
    return id !== null && [id, `<@${id}>`, `<@!${id}>`].includes(text) ? id : null;
}

function parseFilters(args) {
    const { user, owner, reminder, operation } = args;

    let { from, to } = args;

    const filters = {};

    if (typeof user !== "undefined") {
        filters.actor = parseUser(user);

        if (filters.actor === null) {
            return null;
        }
    }

    if (typeof owner !== "undefined") {
        filters.owner = parseUser(owner);

        if (filters.owner === null) {
            return null;
        }
    }

    if (typeof reminder !== "undefined") {
        filters.reminder = parseId(reminder);

        if (filters.owner == null || filters.reminder === null) {
            return null;
        }
    }

    if (typeof operation !== "undefined") {
        if (!RevisionOperationTypes.has(operation)) {
            return null;
        }

        filters.operation = operation;
    }

    from = from?.trim();
    to = to?.trim();

    if ([from, to].some(date => typeof date !== "undefined" && Util.empty(date))) {
        return null;
    }

    const dates = DateUtil.parseRange(from, to, { complete: true, now: Date.now() });
    return { ...filters, ...dates };
}

async function getDetail(id) {
    const detail = await getClient().reminderManager.auditDetail(id),
        { reason, revertOf, restores } = detail.revision;

    const extraEntries = [];

    if (reason !== null) {
        extraEntries.push(["Reason", code(reason)]);
    }

    if (revertOf !== null) {
        extraEntries.push(["Revert of", code("#" + revertOf)]);
    }

    if (restores !== null) {
        extraEntries.push(["Restores", code("#" + restores)]);
    }

    return await RevisionAuditUtil.createDetailResponse(detail, {
        label: detail.label,
        filePrefix: "reminder-revision",
        extraEntries
    });
}

function createView(command, filters) {
    const getLabel = revision => ReminderRevisionManager.getLabel(revision.key),
        header = fmt`${configEmoji("info")} Reminder audit:`;

    return new ReminderAuditView(command, {
        fetch: page => getClient().reminderManager.audit(filters, page),
        render: async (items, { page }) => {
            const title = fmt`${configEmoji("info")} Reminder audit page ${bold(page)}:`;

            const embed = await RevisionAuditUtil.createListEmbed(items, page, getLabel);
            return ReplyView.withEmbed(title, embed);
        },
        emptyMessage: fmt`${configEmoji("info")} Found ${bold("no")} reminder revisions.`,
        dumpHeader: header,
        formatDump: items => RevisionAuditUtil.formatRevisionList(items, getLabel),
        filename: "reminder_audit.txt"
    });
}

async function sendResult(ctx, body, pageOptions) {
    const recipient = !ctx.isInteraction && ctx.guildId !== null ? ctx.author : null,
        replyOptions = { ephemeral: ctx.isInteraction, throwOnFailure: true };

    try {
        const view = body instanceof ReminderAuditView ? body : null,
            result = view === null ? body : await view.send(ctx, { recipient, pageOptions, replyOptions });

        if (result == null) {
            return;
        }

        if (recipient === null) {
            if (!ctx.replied) {
                await ctx.reply(result, replyOptions);
            }

            return;
        }

        const sent =
            view?.session != null ? result : await getClient().replyDelivery.sendTo(recipient, result, replyOptions);

        if (sent != null) {
            return fmt`${configEmoji("info")} Sent the reminder audit by DM.`;
        }
    } catch (err) {
        if (err.name === "HandlerError") {
            const warning = fmt`${configEmoji("warn")} Could not send the audit. Narrow your filters and try again.`;

            if (ctx.replied) {
                await ctx.reply(warning, replyOptions);
                return;
            }

            return warning;
        } else if (recipient === null) {
            throw err;
        } else if (!isErrorCode("cannotSendToUser", err)) {
            getLogger().error("Could not deliver reminder audit:", err);
        }
    }

    return fmt`${configEmoji("warn")} Could not deliver the reminder audit privately.`;
}

class ReminderAuditCommand {
    static info = {
        name: "audit",
        parent: "reminder",
        subcommand: true,
        allowed: "admin",
        args: "[revision_id] [--options]",
        description:
            "Privately inspect reminder history. With no filters, show all changes newest first. Supply a global revision number alone for its details.",
        usage: "Filter by --user (actor), --owner, --op (import, create, update, delete, revert), --from and --to. Combine --owner with --reminder to follow a reminder across restores. Use --page and --limit (1 to 20) or --all for the complete matching history. Examples: --op delete --page 2, --from 2026-01-01 --all.",
        arguments: [
            ...Paginator.getArguments(),
            { name: "user", kind: "option", aliases: ["actor"] },
            { name: "owner", kind: "option" },
            { name: "reminder", kind: "option" },
            { name: "operation", kind: "option", aliases: ["op"], lowercase: true },
            { name: "from", kind: "option" },
            { name: "to", kind: "option" },
            { name: "id", kind: "rest" }
        ]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const { id, ...args } = ctx.arg();

        if (!Util.empty(id)) {
            const revision = parseId(id);

            if (revision === null || Object.values(args).some(value => typeof value !== "undefined")) {
                return this.formatUsageReply();
            }

            try {
                const detail = await getDetail(revision);
                return await sendResult(ctx, detail);
            } catch (err) {
                if (err.name !== "ReminderError") {
                    throw err;
                }

                return fmt`${configEmoji("warn")} ${err.message}.`;
            }
        }

        if (
            typeof args.all !== "undefined" &&
            (typeof args.page !== "undefined" || typeof args.limit !== "undefined")
        ) {
            return this.formatUsageReply();
        }

        let filters;

        try {
            filters = parseFilters(args);
        } catch (err) {
            if (err.name !== "UtilError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}`;
        }

        if (filters === null) {
            return this.formatUsageReply();
        }

        const pageOptions = Paginator.getOptions(ctx, {
            defaultLimit: ReminderRevisionManager.defaultListLimit,
            maxLimit: 20
        });

        const view = createView(this, filters);
        return await sendResult(ctx, view, pageOptions);
    }
}

export default ReminderAuditCommand;
