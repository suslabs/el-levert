import { PermissionManageModes } from "../../structures/permission/PermissionManageModes.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";
import ObjectUtil from "../../util/ObjectUtil.js";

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
        return getConfig().enablePermissions;
    }

    async findTargetUser(ctx, query) {
        query = String(query ?? "").trim();

        if (Util.empty(query)) {
            return null;
        }

        const find = Util.first(await getClient().findUsers(query, { sv_id: ctx.guildId }));
        return find?.user ?? null;
    }

    parseFallbackUserId(text) {
        text = String(text ?? "").trim();

        if (Util.empty(text)) {
            return null;
        }

        const mention = Util.first(DiscordUtil.findMentions(text));

        if (typeof mention !== "undefined" && (text === `<@${mention}>` || text === `<@!${mention}>`)) {
            return mention;
        }

        return text;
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
