import PermissionRevisionManager from "../../managers/database/revision/PermissionRevisionManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

async function getDetail(id, subject) {
    let detail;

    try {
        detail = await getClient().permManager.auditDetail(id, subject);
    } catch (err) {
        if (err.name !== "PermissionError") {
            throw err;
        }

        return fmt`${configEmoji("warn")} ${err.message}.`;
    }

    return await RevisionAuditUtil.createDetailResponse(detail, {
        filePrefix: "permission-revision",
        label: detail.label,
        perSubject: true
    });
}

function createView(filters, text) {
    const perSubject = filters.subject !== null;

    const scope = perSubject ? fmt` for ${bold(text)}` : "";

    const getLabel = revision => getClient().permManager.revisions.getLabel(revision.target, revision.key);

    return new PageView({
        defaultLimit: PermissionRevisionManager.defaultListLimit,
        maxLimit: 20,
        fetch: page => getClient().permManager.audit(filters, page),
        render: async (items, { page }) => {
            const header = fmt`${configEmoji("info")} Permission audit page ${bold(page)}${scope}:`;

            const embed = await RevisionAuditUtil.createListEmbed(items, page, getLabel, { perSubject });
            return ReplyView.withEmbed(header, embed);
        },
        emptyMessage: fmt`${configEmoji("info")} Found ${bold("no")} permission revisions.`,
        dumpHeader: fmt`${configEmoji("info")} Permission audit${scope}:`,
        formatDump: items => RevisionAuditUtil.formatRevisionList(items, getLabel, { perSubject }),
        filename: "permission_audit.txt"
    });
}

class PermAuditCommand {
    static info = {
        name: "audit",
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "[subject] [revision_id] [--options]",
        description: "View permission revisions or inspect a revision diff. Use --all to list all changes.",
        usage: `- [subject]: A group name or user/group with an exact name, mention, ID, me or self.
- [revision_id]: The number in the subject list, or a global ID for that subject if no local number matches.
- --user, --actor <user>: Filter by author using me, self, an exact name, ID, mention or unknown.
- --target <type>: Filter by permission_group or permission_user.
- --op, --operation <op>: Filter by operation.
- --from <date>, --to <date>: Filter by date range.
- --page <number>: Page number of results (default: 1).
- --limit <number>: Entries per page (1-20, default: 10).
- --all: Dump all matching revisions.`,
        arguments: [
            ...Paginator.getArguments(),
            { name: "user", kind: "option", aliases: ["actor"] },
            { name: "operation", kind: "option", aliases: ["op"], lowercase: true },
            { name: "target", kind: "option", lowercase: true },
            { name: "from", kind: "option" },
            { name: "to", kind: "option" },
            { name: "scopeArgs", kind: "list", type: "string" }
        ]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        if (Util.empty(ctx.argsText) || !ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const args = ctx.arg("scopeArgs");

        if (args.length > 2) {
            return this.formatUsageReply();
        }

        const [text, revision] = args,
            id = RevisionAuditUtil.parseRevisionId(revision);

        if (typeof revision !== "undefined" && id === null) {
            return fmt`${configEmoji("warn")} Invalid revision ID: ${code(revision)}.`;
        }

        let subject = null;

        if (typeof text !== "undefined") {
            const result = await this.parentCmd.resolveSubject(ctx, text);

            if (result.error) {
                return fmt`${configEmoji("warn")} ${result.error}`;
            }

            subject = result.subject;
        }

        if (id !== null) {
            if (["user", "operation", "target", "from", "to"].some(name => typeof ctx.arg(name) !== "undefined")) {
                return fmt`${configEmoji("warn")} List filters apply to revision lists only.`;
            }

            return await getDetail(id, subject);
        }

        const dates = RevisionAuditUtil.parseDates(ctx);

        if (dates.error) {
            return fmt`${configEmoji("warn")} ${dates.error}`;
        }

        const { actor, error } = await UserCommandUtil.resolveActor(ctx);

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        const filters = {
            subject,
            target: ctx.arg("target"),
            actor,
            operation: ctx.arg("operation"),
            ...dates
        };

        const view = createView(filters, text);
        return await view.send(ctx);
    }
}

export default PermAuditCommand;
