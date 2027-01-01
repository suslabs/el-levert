import ConfirmationPrompt from "../../structures/views/ConfirmationPrompt.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";

function formatSingleRevert(item, requestedName) {
    const { tag: restored, current, revision } = item,
        name = requestedName ?? item.subject?.key.name ?? restored?.name;

    if (restored === null) {
        return fmt`${configEmoji("ok")} Reverted tag ${bold(name)} by deleting it.`;
    } else if (current !== null && current.name !== restored.name) {
        return fmt`${configEmoji("ok")} Reverted tag ${bold(current.name)} to ${bold(restored.name)}.`;
    } else if (restored.name !== name) {
        return fmt`${configEmoji("ok")} Reverted tag ${bold(name)} to ${bold(restored.name)}.`;
    } else {
        return fmt`${configEmoji("ok")} Reverted tag ${bold(restored.name)} to revision ${bold("#" + revision)}.`;
    }
}

function formatPlanAction(item) {
    const name = item.subject.key.name;

    if (item.restored === null) {
        return fmt`- ${bold(name)}: delete (undo #${item.targetRevision.id})`;
    } else if (item.current !== null && item.current.name !== item.restored.name) {
        return fmt`- ${bold(item.current.name)}: restore ${bold(item.restored.name)} (to #${item.revision})`;
    } else if (item.restored.name !== name) {
        return fmt`- ${bold(name)}: restore ${bold(item.restored.name)} (to #${item.revision})`;
    } else {
        return fmt`- ${bold(item.restored.name)}: restore to revision ${bold("#" + item.revision)}`;
    }
}

function formatBatchPreview(plan) {
    const count = plan.items.length,
        header = fmt`${configEmoji("warn")} Revert ${bold(count)} tag${Util.s(count)}?`;

    const lines = plan.items.map(formatPlanAction);

    if (!Util.empty(plan.skipped)) {
        const skipped = plan.skipped.map(entry => code(entry.label)).join(", ");
        lines.push(fmt`Skipping already-in-state: ${skipped}`);
    }

    return RevisionAuditUtil.createRevertConfirmReply(header, lines, "tag-revert-preview.txt");
}

function formatBatchResult(result) {
    const { items, skipped } = result;

    if (Util.single(items) && Util.empty(skipped)) {
        return formatSingleRevert(Util.first(items));
    }

    let msg = fmt`${configEmoji("ok")} Reverted ${bold(items.length)} tag${Util.s(items)}.`;

    if (!Util.empty(skipped)) {
        msg = fmt`${msg} Skipped ${bold(skipped.length)} already in state.`;
    }

    return msg;
}

function validateTagName(parentCmd, manager, rawName) {
    const conflict = parentCmd.checkCommand(rawName);

    if (conflict !== null) {
        return { name: null, error: conflict };
    }

    const [name, err] = manager.checkName(rawName, false);

    if (err !== null) {
        return { name: null, error: fmt`${configEmoji("warn")} ${err}.` };
    }

    return { name, error: null };
}

async function runTagRevert(cb) {
    try {
        return await cb();
    } catch (err) {
        if (err.name !== "TagError") {
            throw err;
        }

        return fmt`${configEmoji("warn")} ${err.message}.`;
    }
}

async function runBatchRevert(cmd, ctx, manager, request, mod, skip, requireConfirm = true) {
    return await runTagRevert(async () => {
        if (!requireConfirm || skip) {
            const result = await manager.revertBatch(request, ctx.author.id, {
                actor: ctx.author.id,
                mod
            });

            return formatBatchResult(result);
        }

        const plan = await manager.inspectBatchRevert(request, ctx.author.id, { mod }),
            confirmation = new ConfirmationPrompt(
                cmd,
                { request, expectedLatest: plan.expectedLatest },
                { args: ctx.argsText, label: "Revert" }
            );

        await confirmation.send(ctx, formatBatchPreview(plan));
    });
}

class TagRevertCommand {
    static info = {
        name: "revert",
        args: "<name> [revision_id] | <name ...> | <id|start-end ...> [--skip]",
        description:
            "Restores tags to previous revisions or undoes edits. Supports single tag reverts, multiple tag names (undo latest on each), global revision IDs, and inclusive ranges (e.g. 12-14). Tag owners can revert their own latest actions within one hour; moderators can revert arbitrary revision IDs and ranges.",
        usage: "- <name> [revision_id]: Revert a tag (or restore to a specific revision as a moderator).\n- <name ...>: Undo the latest edit on multiple tags (with confirmation).\n- <id|start-end ...>: Undo one or more global revision IDs or inclusive ranges (moderators only).\n- --skip: Skip the confirmation prompt for batch reverts.",
        parser: {
            requireArgs: true
        },
        parent: "tag",
        subcommand: true,
        arguments: [ConfirmationPrompt.skipArg, { name: "targets", kind: "list", lowercase: true }]
    };

    load() {
        return getConfig().features.auditLog;
    }

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const { targets, skip } = ctx.arg();

        if (Util.empty(targets)) {
            return this.formatUsageReply();
        }

        const manager = getClient().tagManager,
            mod = getClient().permManager.allowed(ctx.perm, "mod");

        const prompt = ConfirmationPrompt.fromContext(ctx);

        if (prompt !== null) {
            const data = await prompt.confirm(ctx, this);

            if (data === null) {
                return fmt`${configEmoji("warn")} This confirmation is no longer valid. Request revert again.`;
            }

            return await runTagRevert(async () => {
                const result = await manager.revertBatch(data.request, ctx.author.id, {
                    actor: ctx.author.id,
                    mod,
                    expectedLatest: data.expectedLatest
                });

                return formatBatchResult(result);
            });
        }

        const selection = RevisionAuditUtil.parseRevisionSelection(targets);

        if (selection !== null) {
            return await runBatchRevert(this, ctx, manager, { selection }, mod, skip, selection.isMultiple);
        }

        const singleRevisionId = targets.length === 2 ? RevisionAuditUtil.parseRevisionId(targets[1]) : null,
            isSingleTag = Util.single(targets) || singleRevisionId !== null;

        if (isSingleTag) {
            const { name, error } = validateTagName(this.parentCmd, manager, targets[0]);

            if (error !== null) {
                return error;
            }

            const revisionId = singleRevisionId ?? undefined;

            return await runTagRevert(async () => {
                const result = await manager.revert(name, revisionId, ctx.author.id, {
                    actor: ctx.author.id,
                    mod
                });

                return formatSingleRevert(result, name);
            });
        }

        if (ArrayUtil.hasDuplicates(targets)) {
            return fmt`${configEmoji("warn")} Duplicate tag name in revert selection.`;
        }

        const names = [];

        for (const rawName of targets) {
            const { name, error } = validateTagName(this.parentCmd, manager, rawName);

            if (error !== null) {
                return error;
            }

            names.push(name);
        }

        return await runBatchRevert(this, ctx, manager, { subjects: names }, mod, skip);
    }
}

export default TagRevertCommand;
