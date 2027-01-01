import PermissionRevisionTargets from "../../managers/database/revision/PermissionRevisionTargets.js";
import ConfirmationPrompt from "../../structures/views/ConfirmationPrompt.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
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

async function checkBatchRevert(ctx, parent, plan) {
    for (const item of plan.items) {
        const warning = await checkRevert(ctx, parent, item);

        if (warning !== null) {
            return warning;
        }
    }

    return null;
}

function formatPlanAction(manager, item) {
    const label = manager.revisions.getLabel(item.target, item.subject.key);

    if (item.restored === null) {
        return fmt`- ${bold(label)}: delete (undo #${item.targetRevision.id})`;
    }

    const restoredLabel = manager.revisions.getLabel(item.target, item.restored);
    return fmt`- ${bold(label)}: restore ${bold(restoredLabel)} (undo #${item.targetRevision.id})`;
}

function formatBatchPreview(manager, plan) {
    const count = plan.items.length,
        header = fmt`${configEmoji("warn")} Revert ${bold(count)} permission change${Util.s(count)}?`;

    const lines = plan.items.map(item => formatPlanAction(manager, item));

    if (!Util.empty(plan.skipped)) {
        const skipped = plan.skipped.map(entry => code(entry.label)).join(", ");
        lines.push(fmt`Skipping already-in-state: ${skipped}`);
    }

    return RevisionAuditUtil.createRevertConfirmReply(header, lines, "permission-revert-preview.txt");
}

function formatSingleResult(manager, item) {
    if (item.restored === null) {
        return fmt`${configEmoji("ok")} Reverted the permission subject by deleting it.`;
    }

    const label = manager.revisions.getLabel(item.target, item.restored);
    return fmt`${configEmoji("ok")} Reverted permission subject ${bold(label)}.`;
}

function formatBatchResult(manager, result) {
    const { items, skipped } = result;

    if (Util.single(items) && Util.empty(skipped)) {
        return formatSingleResult(manager, Util.first(items));
    }

    let msg = fmt`${configEmoji("ok")} Reverted ${bold(items.length)} permission change${Util.s(items)}.`;

    if (!Util.empty(skipped)) {
        msg = fmt`${msg} Skipped ${bold(skipped.length)} already in state.`;
    }

    return msg;
}

async function runPermRevert(cb) {
    try {
        return await cb();
    } catch (err) {
        if (err.name !== "PermissionError") {
            throw err;
        }

        return fmt`${configEmoji("warn")} ${err.message}.`;
    }
}

async function runBatchRevert(cmd, ctx, manager, request, skip, requireConfirm = true) {
    return await runPermRevert(async () => {
        const plan = await manager.inspectBatchRevert(request),
            warning = await checkBatchRevert(ctx, cmd.parentCmd, plan);

        if (warning !== null) {
            return warning;
        }

        if (requireConfirm && !skip) {
            const confirmation = new ConfirmationPrompt(
                cmd,
                { request, expectedLatest: plan.expectedLatest },
                { args: ctx.argsText, label: "Revert" }
            );

            await confirmation.send(ctx, formatBatchPreview(manager, plan));
            return;
        }

        const result = await manager.revertBatch(request, {
            actor: ctx.author.id,
            expectedLatest: plan.expectedLatest
        });

        return formatBatchResult(manager, result);
    });
}

class PermRevertCommand {
    static info = {
        name: "revert",
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group|membership> <subject> [revision_id] | <subject ...> | <id|start-end ...> [--skip]",
        description:
            "Restore permission groups or memberships to previous states or undo changes. Supports single subjects, multiple subjects (undo latest on each), global revision IDs, and inclusive ranges (e.g. 12-14).",
        usage: "Use group group_name or membership user/group_name with an exact name, mention, ID, me or self. Pass multiple subjects or global revision IDs/ranges (e.g. 12 14-16) to revert together with confirmation. Use --skip to skip confirmation.",
        parser: { requireArgs: true },
        arguments: [ConfirmationPrompt.skipArg, { name: "revertData", kind: "list", type: "string" }]
    };

    load() {
        return getConfig().features.auditLog;
    }

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const { revertData: args, skip } = ctx.arg();

        if (Util.empty(args)) {
            return this.formatUsageReply();
        }

        const manager = getClient().permManager,
            prompt = ConfirmationPrompt.fromContext(ctx);

        if (prompt !== null) {
            const data = await prompt.confirm(ctx, this);

            if (data === null) {
                return fmt`${configEmoji("warn")} This confirmation is no longer valid. Request revert again.`;
            }

            return await runPermRevert(async () => {
                const plan = await manager.inspectBatchRevert(data.request),
                    warning = await checkBatchRevert(ctx, this.parentCmd, plan);

                if (warning !== null) {
                    return warning;
                }

                const result = await manager.revertBatch(data.request, {
                    actor: ctx.author.id,
                    expectedLatest: data.expectedLatest
                });

                return formatBatchResult(manager, result);
            });
        }

        const selection = RevisionAuditUtil.parseRevisionSelection(args);

        if (selection !== null) {
            return await runBatchRevert(this, ctx, manager, { selection }, skip, selection.isMultiple);
        }

        const firstArg = args[0].toLowerCase();

        let explicitType, rest;

        if (["group", "membership"].includes(firstArg)) {
            explicitType = firstArg;
            rest = args.slice(1);

            if (Util.empty(rest)) {
                return this.formatUsageReply();
            }
        } else {
            rest = args;
        }

        const singleRevisionId = rest.length === 2 ? RevisionAuditUtil.parseRevisionId(rest[1]) : null,
            isSingleSubject = Util.single(rest) || singleRevisionId !== null;

        if (isSingleSubject) {
            const [text] = rest,
                { subject, error } = await this.parentCmd.resolveSubject(ctx, text, explicitType);

            if (error) {
                return fmt`${configEmoji("warn")} ${error}`;
            }

            return await runPermRevert(async () => {
                const plan = await manager.inspectRevert(subject, singleRevisionId),
                    warning = await checkRevert(ctx, this.parentCmd, plan);

                if (warning !== null) {
                    return warning;
                }

                const restored = await manager.revert(subject, singleRevisionId, { actor: ctx.author.id });
                return formatSingleResult(manager, { target: subject.target, restored });
            });
        }

        const subjects = [];

        for (const text of rest) {
            const { subject, error } = await this.parentCmd.resolveSubject(ctx, text, explicitType);

            if (error) {
                return fmt`${configEmoji("warn")} ${error}`;
            }

            subjects.push(subject);
        }

        return await runBatchRevert(this, ctx, manager, { subjects }, skip);
    }
}

export default PermRevertCommand;
