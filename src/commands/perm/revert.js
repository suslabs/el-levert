import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import PermissionRevisionTargets from "../../managers/database/revision/PermissionRevisionTargets.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

function parseArgs(data) {
    const [subject, remaining] = PositionalCommandReader.split(data);

    if (Util.empty(subject)) {
        return null;
    }

    const [revisionText, extra] = PositionalCommandReader.split(remaining);

    if (!Util.empty(extra)) {
        return null;
    }

    if (Util.empty(revisionText)) {
        return {
            subject,
            revisionId: null
        };
    }

    const revisionId = Number(revisionText);
    return Number.isInteger(revisionId) ? { subject, revisionId } : null;
}

async function getMembershipTarget(subject, ctx, parentCmd) {
    if (Util.empty(subject)) {
        return {
            target: null,
            error: fmt`Membership must use the form ${bold("user_id/group_name")}.`
        };
    }

    const parts = subject.split("/");

    if (parts.length !== 2) {
        return {
            target: null,
            error: fmt`Membership must use the form ${bold("user_id/group_name")}.`
        };
    }

    const [userText, rawGroup] = parts;

    if (Util.empty(userText) || Util.empty(rawGroup)) {
        return {
            target: null,
            error: fmt`Membership must use the form ${bold("user_id/group_name")}.`
        };
    }

    const permManager = getClient().permManager,
        [group, groupErr] = permManager.checkName(rawGroup, false, false);

    if (groupErr !== null) {
        return {
            target: null,
            error: fmt`${groupErr}.`
        };
    }

    const targetUser = await parentCmd.findTargetUser(ctx, userText),
        rawUserId = targetUser?.id ?? parentCmd.parseFallbackUserId(userText),
        [userId, userErr] = permManager.checkUserId(rawUserId, false);

    if (userErr !== null) {
        return {
            target: null,
            error: fmt`${userErr}.`
        };
    }

    return {
        target: {
            target: PermissionRevisionTargets.user,
            user: userId,
            group
        },
        error: null
    };
}

async function getTarget(targetType, subject, ctx, parentCmd) {
    switch (targetType) {
        case "group": {
            const [name, err] = getClient().permManager.checkName(subject, false, false);

            if (err !== null) {
                return {
                    target: null,
                    error: fmt`${err}.`
                };
            }

            return {
                target: {
                    target: PermissionRevisionTargets.group,
                    name
                },
                error: null
            };
        }
        case "membership":
            return await getMembershipTarget(subject, ctx, parentCmd);
        default:
            return {
                target: null,
                error: fmt`Target must be ${bold("group")} or ${bold("membership")}.`
            };
    }
}

class PermRevertCommand {
    static info = {
        name: "revert",
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group|membership> <subject> [revision_id]",
        description:
            "Restore a permission group or user membership to a previous revision state or undo the latest change.",
        usage: "- <group|membership>: Entity type to revert ('group' or 'membership').\n- <subject>: Group name or user identifier.\n- [revision_id]: Specific revision ID to restore (omitting reverts latest action).",
        parser: {
            requireArgs: true
        },
        arguments: [
            {
                name: "targetType",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "revertData",
                kind: "rest"
            }
        ]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        const args = parseArgs(ctx.arg("revertData"));

        if (args === null) {
            return this.formatUsageReply(
                "group group_name [revision_id] | membership user_id/group_name [revision_id]"
            );
        }

        const { revisionId, subject } = args,
            targetType = ctx.arg("targetType");

        const { target, error } = await getTarget(targetType, subject, ctx, this.parentCmd);

        if (target === null) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        const permManager = getClient().permManager;

        let plan;

        try {
            plan = await permManager.inspectRevert(target, revisionId);
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        switch (target.target) {
            case PermissionRevisionTargets.group: {
                if (plan.currentGroup !== null) {
                    const levelErr = this.parentCmd.checkLevel(ctx, plan.currentGroup.level, "revert a group");

                    if (levelErr !== null) {
                        return levelErr;
                    }

                    const selfErr = await this.parentCmd.checkSelfGroup(
                        ctx,
                        plan.currentGroup,
                        "revert a group you are a part of"
                    );

                    if (selfErr !== null) {
                        return selfErr;
                    }
                }

                if (plan.restored !== null) {
                    const levelErr = this.parentCmd.checkLevel(ctx, plan.restored.level, "revert a group", {
                        connector: "to have"
                    });

                    if (levelErr !== null) {
                        return levelErr;
                    }
                }

                break;
            }
            case PermissionRevisionTargets.user: {
                if (plan.targetGroup !== null) {
                    const levelErr = this.parentCmd.checkLevel(
                        ctx,
                        plan.targetGroup.level,
                        "revert a membership in a group"
                    );

                    if (levelErr !== null) {
                        return levelErr;
                    }
                }

                const selfErr = this.parentCmd.checkSelfUser(ctx, target.user, "revert your own membership");

                if (selfErr !== null) {
                    return selfErr;
                }

                break;
            }
        }

        let restored;

        try {
            restored = await permManager.revert(target, revisionId, ctx.author.id, {
                actor: ctx.author.id
            });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        if (restored === null) {
            return fmt`${configEmoji("ok")} Reverted the permission subject by deleting it.`;
        }

        const label =
            target.target === PermissionRevisionTargets.user ? `${restored.user} in ${restored.group}` : restored.name;

        return fmt`${configEmoji("ok")} Reverted permission subject ${bold(label)}.`;
    }
}

export default PermRevertCommand;
