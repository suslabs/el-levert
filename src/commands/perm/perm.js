import PermissionRevisionTargets from "../../managers/database/revision/PermissionRevisionTargets.js";
import { PermissionManageModes } from "../../structures/permission/PermissionManageModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ObjectUtil from "../../util/ObjectUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

import PermissionError from "../../errors/PermissionError.js";

function formatSelfWarning(action) {
    return fmt`${configEmoji("warn")} Can't ${action}.`;
}

class PermCommand {
    static info = {
        name: "perm",
        aliases: ["p"],
        args: "<subcommand> [args]",
        description: "Manage users, groups, and permission levels.",
        usage: "- <subcommand>: Permission management operation to execute.",
        subcommands: [
            "add",
            "remove",
            "remove_all",
            "list",
            "add_group",
            "remove_group",
            "update_group",
            "check",
            "audit",
            "audit_clear",
            "revert"
        ]
    };

    static unchangedArgs = Object.freeze({
        empty: "",
        unchanged: "unchanged"
    });

    static validUnchangedArgs = new Set(Object.values(this.unchangedArgs));

    load() {
        return getConfig().features.permissions;
    }

    async resolveSubject(ctx, text, type) {
        const parts = text.split("/");
        type ??= Util.single(parts) ? "group" : "membership";

        if (typeof type === "string") {
            type = type.toLowerCase();
        }

        if (!["group", "membership"].includes(type)) {
            return { error: fmt`Target must be ${bold("group")} or ${bold("membership")}.` };
        }

        if (type === "membership") {
            if (parts.length !== 2 || parts.some(part => Util.empty(part.trim()))) {
                return { error: fmt`Membership must use the form ${bold("user/group_name")}.` };
            }
        }

        const manager = getClient().permManager;

        const groupName = type === "group" ? text : parts[1],
            [name, groupError] = manager.checkName(groupName, false, false);

        if (groupError !== null) {
            return { error: fmt`${groupError}.` };
        }

        if (type === "group") {
            const subject = { target: PermissionRevisionTargets.group, name };
            return { subject };
        }

        const { id, error } = await UserCommandUtil.resolveKey(ctx, parts[0]);

        if (error) {
            return { error };
        }

        const [key, userError] = manager.checkUserId(id, false);

        if (userError !== null) {
            return { error: fmt`${userError}.` };
        }

        const subject = { target: PermissionRevisionTargets.user, user: key, group: name };
        return { subject };
    }

    checkLevel(ctx, level, action, options) {
        if (level == null) {
            return null;
        }

        options = ObjectUtil.guaranteeObject(options);

        const pronoun = options.pronoun ?? "your own",
            connector = options.connector ?? "with";

        const permManager = getClient().permManager;

        if (permManager.canManageLevel(ctx.perm, level)) {
            return null;
        }

        let relation, op;

        switch (permManager.manageMode) {
            case PermissionManageModes.strict:
                relation = "higher than or equal to";
                op = "<=";

                break;
            case PermissionManageModes.sameLevel:
                relation = "higher than";
                op = "<";

                break;
            default:
                throw new PermissionError(`Unknown permission manage mode: ${permManager.manageMode}`);
        }

        return fmt`${configEmoji("warn")} Can't ${action} ${connector} a level that is ${relation} ${pronoun}. (${bold(ctx.perm)} ${op} ${bold(level)})`;
    }

    checkSelfUser(ctx, targetUserId, action) {
        if (targetUserId == null || getClient().permManager.canManageUser(ctx.author.id, targetUserId)) {
            return null;
        }

        return formatSelfWarning(action);
    }

    async checkSelfGroup(ctx, group, action) {
        if (group == null || (await getClient().permManager.canManageGroup(ctx.author.id, group))) {
            return null;
        }

        return formatSelfWarning(action);
    }

    isUnchanged(arg) {
        return PermCommand.validUnchangedArgs.has(arg);
    }

    handler(ctx) {
        return fmt`${configEmoji("info")} ${this.formatSubcmdHelp(ctx.perm)}`;
    }
}

export default PermCommand;
