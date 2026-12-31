import PermissionRevisionTargets from "../../managers/database/revision/PermissionRevisionTargets.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";

async function checkRevert(ctx, parent, plan) {
    switch (plan.target) {
        case PermissionRevisionTargets.group: {
            const { currentGroup, restored } = plan;

            const levelError = parent.checkLevel(ctx, currentGroup?.level, "revert a group");

            if (levelError !== null) {
                return levelError;
            }

            const selfError = await parent.checkSelfGroup(ctx, currentGroup, "revert a group you are a part of");

            if (selfError !== null) {
                return selfError;
            }

            return parent.checkLevel(ctx, restored?.level, "revert a group", { connector: "to have" });
        }
        case PermissionRevisionTargets.user: {
            const levelError = parent.checkLevel(ctx, plan.targetGroup?.level, "revert a membership in a group");

            if (levelError !== null) {
                return levelError;
            }

            return parent.checkSelfUser(ctx, plan.subject.key.user, "revert your own membership");
        }
    }
}

class PermRevertCommand {
    static info = {
        name: "revert",
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group|membership> <subject> [revision_id]",
        description: "Restore a permission group or membership to a previous state or undo the latest change.",
        usage: "Use group group_name or membership user/group_name with an exact name, mention, ID, me or self. Give a global revision ID or a subject number. Omit the number to undo the latest change.",
        parser: { requireArgs: true },
        arguments: [{ name: "revertData", kind: "list", type: "string" }]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const args = ctx.arg("revertData");

        if (args.length < 2 || args.length > 3) {
            return this.formatUsageReply();
        }

        const [type, text, revision] = args,
            revisionId = RevisionAuditUtil.parseRevisionId(revision);

        if (typeof revision !== "undefined" && revisionId === null) {
            return this.formatUsageReply();
        }

        const { subject, error } = await this.parentCmd.resolveSubject(ctx, text, type.toLowerCase());

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        const manager = getClient().permManager;

        let restored;

        try {
            const plan = await manager.inspectRevert(subject, revisionId),
                warning = await checkRevert(ctx, this.parentCmd, plan);

            if (warning !== null) {
                return warning;
            }

            restored = await manager.revert(subject, revisionId, { actor: ctx.author.id });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        if (restored === null) {
            return fmt`${configEmoji("ok")} Reverted the permission subject by deleting it.`;
        }

        const label = manager.revisions.getLabel(subject.target, restored);
        return fmt`${configEmoji("ok")} Reverted permission subject ${bold(label)}.`;
    }
}

export default PermRevertCommand;
