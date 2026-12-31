import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

class TagRevertCommand {
    static info = {
        name: "revert",
        args: "<name> [revision_id]",
        description:
            "Restores a tag to a previous revision or undoes the latest edit. Tag owners can revert their own latest actions within one hour; moderators can restore arbitrary revision IDs.",
        usage: "- <name>: The name of the tag to revert.\n- [revision_id]: Specific revision ID to restore (moderators only).",
        parser: {
            requireArgs: true
        },
        parent: "tag",
        subcommand: true,
        arguments: [
            {
                name: "tagName",
                kind: "positional",
                index: 0,
                lowercase: true
            },
            {
                name: "revisionId",
                kind: "positional",
                index: 1,
                type: "integer"
            }
        ]
    };

    load() {
        return getConfig().enableAuditLog;
    }

    async handler(ctx) {
        let t_name = ctx.arg("tagName");

        {
            const err = this.parentCmd.checkCommand(t_name);

            if (err !== null) {
                return err;
            }
        }

        {
            let err;
            [t_name, err] = getClient().tagManager.checkName(t_name, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }
        }

        const revisionId = ctx.arg("revisionId"),
            mod = getClient().permManager.allowed(ctx.perm, "mod");

        let result;

        try {
            result = await getClient().tagManager.revert(t_name, revisionId, ctx.author.id, {
                actor: ctx.author.id,
                mod
            });
        } catch (err) {
            if (err.name !== "TagError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        const { tag: restored, current, target, previous } = result;

        if (restored === null) {
            return fmt`${configEmoji("ok")} Reverted tag ${bold(t_name)} by deleting it.`;
        } else if (current !== null && current.name !== restored.name) {
            return fmt`${configEmoji("ok")} Reverted tag ${bold(current.name)} to ${bold(restored.name)}.`;
        } else if (restored.name !== t_name) {
            return fmt`${configEmoji("ok")} Reverted tag ${bold(t_name)} to ${bold(restored.name)}.`;
        } else {
            const restoredRev = previous ?? target,
                revNum = restoredRev.subjectIndex ?? revisionId;

            return fmt`${configEmoji("ok")} Reverted tag ${bold(restored.name)} to revision ${bold("#" + revNum)}.`;
        }
    }
}

export default TagRevertCommand;
