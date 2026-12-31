import ConfirmationPrompt from "../../structures/views/ConfirmationPrompt.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import DiscordUtil from "../../util/DiscordUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

class PermRemoveCommand {
    static info = {
        name: "remove",
        parent: "perm",
        subcommand: true,
        allowed: "admin",
        args: "<group_name> <user> [--skip]",
        description: "Remove one user from an existing permission group.",
        usage: "Give a group and a unique exact name, mention, ID, me or self. Quote names with spaces. Use --skip to remove immediately.",
        parser: { requireArgs: true },
        arguments: [ConfirmationPrompt.skipArg, { name: "target", kind: "list" }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const { target, skip } = ctx.arg();

        if (target.length !== 2) {
            return this.formatUsageReply();
        }

        const [groupName, userName] = target;

        const manager = getClient().permManager;

        const prompt = ConfirmationPrompt.fromContext(ctx);

        let group, member;

        let userId, userText;

        if (prompt === null) {
            const [name, err] = manager.checkName(groupName, false);

            if (err !== null) {
                return fmt`${configEmoji("warn")} ${err}.`;
            }

            group = await manager.fetchGroup(name);

            if (group === null) {
                return fmt`${configEmoji("warn")} Group ${bold(name)} doesn't exist.`;
            }

            const { target: user, error } = await UserCommandUtil.resolve(ctx, userName, { live: true });

            if (error) {
                return fmt`${configEmoji("warn")} ${error}`;
            }

            userId = user.id;
            userText = DiscordUtil.formatUser(user);
        } else {
            const data = await prompt.confirm(ctx, this);

            if (data === null) {
                return fmt`${configEmoji("warn")} This confirmation is no longer valid. Request removal again.`;
            }

            ({ group, member, userText } = data);
            userId = member.user;
        }

        const action = fmt(false)`remove user ${userText} from a group`,
            levelError = this.parentCmd.checkLevel(ctx, group.level, action);

        if (levelError !== null) {
            return levelError;
        }

        const selfError = this.parentCmd.checkSelfUser(ctx, userId, "remove yourself from a group");

        if (selfError !== null) {
            return selfError;
        }

        if (prompt === null) {
            member = await manager.fetchMembership(group.name, userId);

            if (member === null) {
                return fmt`${configEmoji("warn")} User ${userText} is not in group ${bold(group.name)}.`;
            }

            if (!skip) {
                const confirmation = new ConfirmationPrompt(
                    this,
                    { group, member, userText },
                    { args: ctx.argsText, label: "Remove" }
                );

                await confirmation.send(ctx, fmt`Remove user ${userText} from group ${bold(group.name)}?`);
                return;
            }
        }

        try {
            await manager.remove(group, userId, false, {
                actor: ctx.author.id,
                expectedMembership: member.id
            });
        } catch (err) {
            if (err.name !== "PermissionError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}.`;
        }

        return fmt`${configEmoji("ok")} Removed user ${userText} from group ${bold(group.name)}.`;
    }
}

export default PermRemoveCommand;
