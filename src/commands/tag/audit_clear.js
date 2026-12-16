import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";

class TagAuditClearCommand {
    static info = {
        name: "audit_clear",
        aliases: ["audit-clear"],
        parent: "tag",
        subcommand: true,
        allowed: "owner",
        ownerOnly: true,
        args: "[tag_name] [revision_id] [end_revision_id] [--options]",
        summary: "Clear tag audit history entries.",
        description:
            "Clear tag audit history as the bot owner. Wipes revision entries matching the given tag, revision ID range, or date range, and resets the autoincrement sequence when performing a full wipe.",
        usage: "- [tag_name]: Filter revision wipe to this tag.\n- [revision_id]: Specific revision ID or start of range.\n- [end_revision_id]: End of revision ID range.\n- --from <date>: Clear revisions created on or after date.\n- --to <date>: Clear revisions created on or before date.",
        arguments: [
            {
                name: "from",
                kind: "option"
            },
            {
                name: "to",
                kind: "option"
            },
            {
                name: "scopeArgs",
                kind: "rest"
            }
        ]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        const result = await RevisionAuditUtil.clearAudit(
            ctx,
            getClient().tagManager,
            getClient().permManager.isOwner(ctx.author.id),
            null
        );

        if (result.error) {
            return fmt`${configEmoji("warn")} ${result.error}`;
        }

        return fmt`${configEmoji("ok")} Cleared ${bold(result.count)} tag audit revision${Util.s(result.count)}.`;
    }
}

export default TagAuditClearCommand;
