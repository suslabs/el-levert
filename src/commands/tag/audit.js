import TagRevisionManager from "../../managers/database/revision/TagRevisionManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

function getLabel(revision) {
    return revision.key.name ?? "unknown";
}

async function getDetail(revisionId, tagName) {
    let detail;

    try {
        detail = await getClient().tagManager.auditDetail(revisionId, tagName);
    } catch (err) {
        if (err.name !== "TagError") {
            throw err;
        }

        return fmt`${configEmoji("warn")} ${err.message}.`;
    }

    return await RevisionAuditUtil.createDetailResponse(detail, {
        filePrefix: "tag-revision",
        label: detail.label ?? detail.revision.key.name ?? "unknown",
        perSubject: Util.nonemptyString(tagName)
    });
}

class TagAuditCommand {
    static defaultLimit = TagRevisionManager.defaultListLimit;
    static maxLimit = 20;

    static info = {
        name: "audit",
        parent: "tag",
        subcommand: true,
        allowed: "mod",
        args: "[tag_name] [revision_id] [--options]",
        description: `View recent tag revisions or inspect a specific revision diff.

Calling without a tag name shows the full audit log across all tags. Providing a revision ID displays the full before/after diff for that revision.`,
        usage: `- [tag_name]: Target tag to view revisions for.
- [revision_id]: Specific revision ID to inspect diff.
- --user, --actor <user>: Filter by author using me, self, an exact name, ID, mention or unknown.
- --operation, --op <op>: Filter by operation (import, create, update, delete, revert).
- --from <date>, --to <date>: Filter by date or time range.
- --page <number>: Page number of results (default: 1).
- --limit <number>: Number of entries per page (1-20, default: 10).
- --all: Dump all matching revisions.`,
        arguments: [
            ...Paginator.getArguments(),
            {
                name: "user",
                kind: "option",
                aliases: ["actor"]
            },
            {
                name: "operation",
                kind: "option",
                aliases: ["op"],
                lowercase: true
            },
            {
                name: "from",
                kind: "option"
            },
            {
                name: "to",
                kind: "option"
            },
            {
                name: "firstArg",
                kind: "positional",
                index: 0
            },
            {
                name: "secondArg",
                kind: "positional",
                index: 1
            }
        ]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const firstArg = ctx.arg("firstArg"),
            secondArg = ctx.arg("secondArg");

        const scoped = !Util.empty(secondArg),
            detailId = RevisionAuditUtil.parseRevisionId(scoped ? secondArg : firstArg);

        if (scoped && detailId === null) {
            return fmt`${configEmoji("warn")} Invalid revision ID: ${code(secondArg)}.`;
        }

        if (detailId !== null) {
            if (["user", "operation", "from", "to"].some(name => typeof ctx.arg(name) !== "undefined")) {
                return fmt`${configEmoji("warn")} List filters apply to revision lists only.`;
            }

            return await getDetail(detailId, scoped ? firstArg : undefined);
        }

        const tagName = Util.empty(firstArg) ? null : firstArg.toLowerCase();

        const dates = RevisionAuditUtil.parseDates(ctx);

        if (dates.error) {
            return fmt`${configEmoji("warn")} ${dates.error}`;
        }

        const { actor, error } = await UserCommandUtil.resolveActor(ctx);

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        const filterOpts = {
            name: tagName,
            actor,
            operation: ctx.arg("operation") ?? null,
            ...dates
        };

        const perSubject = tagName !== null;

        const scope = perSubject ? fmt` for ${bold(tagName)}` : "";

        const view = new PageView({
            defaultLimit: TagAuditCommand.defaultLimit,
            maxLimit: TagAuditCommand.maxLimit,
            fetch: page => getClient().tagManager.audit(filterOpts, page),
            render: async (items, { page }) => {
                const header = fmt`${configEmoji("info")} Tag audit page ${bold(page)}${scope}:`;

                const embed = await RevisionAuditUtil.createListEmbed(items, page, getLabel, { perSubject });
                return ReplyView.withEmbed(header, embed);
            },
            emptyMessage: fmt`${configEmoji("info")} Found ${bold("no")} tag revisions.`,
            dumpHeader: fmt`${configEmoji("info")} Tag audit${scope}:`,
            formatDump: items => RevisionAuditUtil.formatRevisionList(items, getLabel, { perSubject }),
            filename: "tag_audit.txt"
        });

        return await view.send(ctx);
    }
}

export default TagAuditCommand;
