import PositionalCommandReader from "../../parsers/command/reader/PositionalCommandReader.js";

import PermissionRevisionTargets from "../../managers/database/revision/PermissionRevisionTargets.js";

import { getClient, getConfig, getEmoji } from "../../LevertClient.js";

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

async function getMembershipTarget(subject, ctx) {
    if (Util.empty(subject)) {
        return null;
    }

    const parts = subject.split("/");

    if (parts.length !== 2) {
        return null;
    }

    const [userText, group] = parts;

    if (Util.empty(userText) || Util.empty(group)) {
        return null;
    }

    let userId = userText;

    const sv_id = ctx.guildId,
        find = Util.first(await getClient().findUsers(userText, sv_id ? { sv_id } : {}));

    if (typeof find !== "undefined") {
        userId = find.id;
    }

    return {
        target: PermissionRevisionTargets.user,
        user: userId,
        group
    };
}

async function getTarget(targetType, subject, ctx) {
    switch (targetType) {
        case "group":
            return {
                target: PermissionRevisionTargets.group,
                name: subject
            };
        case "membership":
            return await getMembershipTarget(subject, ctx);
        default:
            return null;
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

        const target = await getTarget(targetType, subject, ctx);

        if (target === null) {
            const msg =
                targetType === "membership"
                    ? fmt`Membership must use the form ${bold("user_id/group_name")}.`
                    : fmt`Target must be ${bold("group")} or ${bold("membership")}.`;

            return fmt(true)`${configEmoji("warn")} ${msg}`;
        }

        try {
            const restored = await getClient().permManager.revert(target, revisionId, ctx.msg.author.id, {
                actor: ctx.msg.author.id
            });

            if (restored === null) {
                return `${getEmoji("ok")} Reverted the permission subject by deleting it.`;
            }

            const label =
                target.target === PermissionRevisionTargets.user
                    ? `${restored.user} in ${restored.group}`
                    : restored.name;

            return fmt(true)`${configEmoji("ok")} Reverted permission subject ${bold(label)}.`;
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return `${getEmoji("warn")} ${err.message}.`;
        }
    }
}

export default PermRevertCommand;
