import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";

class PermAuditClearCommand {
    static info = {
        name: "audit_clear",
        aliases: ["audit-clear"],
        parent: "perm",
        subcommand: true,
        allowed: "owner",
        ownerOnly: true,
        args: "[subject] [revision_id] [end_revision_id] [--options]",
        description:
            "Clear permission audit history as the bot owner. Wipes revision entries matching the given criteria and resets the autoincrement sequence on a full wipe.",
        usage: "Supply a group name or user/group with an exact name, mention, ID, me or self. Give one revision number, two inclusive bounds, or --from and --to dates. With no arguments this clears all permission history.",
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
                kind: "list",
                type: "string"
            }
        ]
    };

    load() {
        return getConfig().features.auditLog;
    }

    async handler(ctx) {
        const scope = RevisionAuditUtil.parseClearScope(ctx);

        if (scope.error) {
            return fmt`${configEmoji("warn")} ${scope.error}`;
        }

        if (scope.subject !== null) {
            const { subject, error } = await this.parentCmd.resolveSubject(ctx, scope.subject);

            if (error) {
                return fmt`${configEmoji("warn")} ${error}`;
            }

            scope.subject = subject;
        }

        const count = await getClient().permManager.clearAudit(scope);
        return fmt`${configEmoji("ok")} Cleared ${bold(count)} permission audit revision${Util.s(count)}.`;
    }
}

export default PermAuditClearCommand;
