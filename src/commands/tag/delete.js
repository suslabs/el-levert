import ConfirmationPrompt from "../../structures/views/ConfirmationPrompt.js";
import Paginator from "../../structures/components/Paginator.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

function formatDeletion(ctx, parent, tags, confirm) {
    if (Util.single(tags)) {
        const name = bold(Util.first(tags).name);
        return confirm ? fmt`Delete tag ${name}?` : fmt`${configEmoji("ok")} Deleted tag ${name}.`;
    }

    const header = confirm ? fmt`Delete ${tags.length} tags?` : fmt`${configEmoji("ok")} Deleted ${tags.length} tags.`;

    return Paginator.dumpAll(ctx, {
        items: tags,
        dumpHeader: header,
        formatDump: items => parent.formatNames(items.map(tag => tag.name)),
        filename: "tags.txt"
    });
}

class TagDeleteCommand {
    static info = {
        name: "delete",
        aliases: ["remove"],
        parent: "tag",
        subcommand: true,
        args: "<name> [name ...] [--skip]",
        description: "Delete one or more tags together. Only the tag owner or moderators can delete a tag.",
        usage: "Separate tag names with spaces. Confirm the deletion or use --skip to delete immediately.",
        parser: { requireArgs: true },
        arguments: [ConfirmationPrompt.skipArg, { name: "names", kind: "list", lowercase: true }]
    };

    async handler(ctx) {
        if (!ctx.parseArgs().valid) {
            return this.formatUsageReply();
        }

        const { names, skip } = ctx.arg();

        if (Util.empty(names) || ArrayUtil.hasDuplicates(names)) {
            return this.formatUsageReply();
        }

        const manager = getClient().tagManager;

        const prompt = ConfirmationPrompt.fromContext(ctx);

        let tags;

        if (prompt === null) {
            tags = [];

            for (const rawName of names) {
                const conflict = this.parentCmd.checkCommand(rawName);

                if (conflict !== null) {
                    return conflict;
                }

                const [name, err] = manager.checkName(rawName, false);

                if (err !== null) {
                    return fmt`${configEmoji("warn")} ${err}.`;
                }

                const tag = await manager.fetch(name);

                if (tag === null) {
                    return fmt`${configEmoji("warn")} Tag ${bold(name)} doesn't exist.`;
                }

                tags.push(tag);
            }
        } else {
            tags = await prompt.confirm(ctx, this);

            if (tags === null) {
                return fmt`${configEmoji("warn")} This confirmation is no longer valid. Request deletion again.`;
            }
        }

        for (const tag of tags) {
            const err = await this.parentCmd.checkOwner(tag, ctx, this.name);

            if (err !== null) {
                return err;
            }
        }

        if (prompt === null && !skip) {
            const body = await formatDeletion(ctx, this.parentCmd, tags, true);
            const confirmation = new ConfirmationPrompt(this, tags, { args: ctx.argsText, label: "Delete" });

            await confirmation.send(ctx, body);
            return;
        }

        const options = { actor: ctx.author.id };

        try {
            if (Util.single(tags)) {
                await manager.delete(Util.first(tags), false, options);
            } else {
                await manager.deleteMany(tags, false, options);
            }
        } catch (err) {
            if (err.name !== "TagError") {
                throw err;
            }

            return fmt`${configEmoji("warn")} ${err.message}. Nothing was deleted.`;
        }

        return await formatDeletion(ctx, this.parentCmd, tags, false);
    }
}

export default TagDeleteCommand;
