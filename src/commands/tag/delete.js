import ConfirmationPrompt from "../../structures/views/ConfirmationPrompt.js";
import Paginator from "../../structures/components/Paginator.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji, join } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";

const maxWarnedAliases = 10;

async function collectExternalAliases(manager, tags) {
    const deletedNames = new Set(tags.map(tag => tag.name)),
        direct = new Map(),
        pipeline = new Map();

    for (const tag of tags) {
        const refs = await manager.fetchReferences(tag.name, false);

        if (refs === null) {
            continue;
        }

        for (const alias of refs.aliases) {
            if (!deletedNames.has(alias.name)) {
                direct.set(alias.name, alias);
            }
        }

        for (const alias of refs.pipelineAliases) {
            if (!deletedNames.has(alias.name)) {
                pipeline.set(alias.name, alias);
            }
        }
    }

    for (const name of direct.keys()) {
        pipeline.delete(name);
    }

    return {
        aliases: Array.from(direct.values()).sort((a, b) => a.name.localeCompare(b.name)),
        pipelineAliases: Array.from(pipeline.values()).sort((a, b) => a.name.localeCompare(b.name))
    };
}

function formatAliasList(aliases) {
    const shown = aliases.slice(0, maxWarnedAliases).map(alias => bold(alias.name)),
        remaining = aliases.length - shown.length;

    if (remaining > 0) {
        return fmt`${join(shown, ", ")} and ${remaining} more`;
    }

    return join(shown, ", ");
}

function formatAliasWarning(refs, confirm) {
    const lines = [],
        verb = confirm ? "will break" : "may now be broken";

    if (!Util.empty(refs.aliases)) {
        const s = Util.s(refs.aliases, "es");
        lines.push(fmt`${configEmoji("warn")} Direct alias${s} that ${verb}: ${formatAliasList(refs.aliases)}.`);
    }

    if (!Util.empty(refs.pipelineAliases)) {
        const s = Util.s(refs.pipelineAliases, "es");
        lines.push(
            fmt`${configEmoji("warn")} Pipeline alias${s} that ${verb}: ${formatAliasList(refs.pipelineAliases)}.`
        );
    }

    return Util.empty(lines) ? null : join(lines, "\n");
}

function formatDeletion(ctx, parent, tags, confirm, warning = null) {
    if (Util.single(tags)) {
        const name = bold(Util.first(tags).name),
            base = confirm ? fmt`Delete tag ${name}?` : fmt`${configEmoji("ok")} Deleted tag ${name}.`;

        return warning === null ? base : fmt`${base}\n${warning}`;
    }

    const base = confirm ? fmt`Delete ${tags.length} tags?` : fmt`${configEmoji("ok")} Deleted ${tags.length} tags.`,
        header = warning === null ? base : fmt`${base}\n${warning}`;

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
            const refs = await collectExternalAliases(manager, tags),
                warning = formatAliasWarning(refs, true),
                body = await formatDeletion(ctx, this.parentCmd, tags, true, warning);

            const confirmation = new ConfirmationPrompt(this, tags, { args: ctx.argsText, label: "Delete" });

            await confirmation.send(ctx, body);
            return;
        }

        let skipWarning = null;

        if (skip) {
            const refs = await collectExternalAliases(manager, tags);
            skipWarning = formatAliasWarning(refs, false);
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

        return await formatDeletion(ctx, this.parentCmd, tags, false, skipWarning);
    }
}

export default TagDeleteCommand;
