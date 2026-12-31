import TagManager from "../../managers/database/TagManager.js";

import Paginator from "../../structures/components/Paginator.js";
import PageView from "../../structures/views/PageView.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient, getConfig } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, list, paragraphs } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import ArrayUtil from "../../util/ArrayUtil.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

function formatTagList(tags, startIndex = 0) {
    return list(
        tags.map(tag => tag.format()),
        { ordered: true, start: startIndex + 1 }
    );
}

function formatFullTags(tags) {
    const [newTags, oldTags] = ArrayUtil.split(tags, tag => tag.isOld);

    const sections = [];

    if (!Util.empty(newTags)) {
        sections.push(fmt`${getConfig().botName} tags:\n${formatTagList(newTags)}`);
    }

    if (!Util.empty(oldTags)) {
        sections.push(fmt`OG Leveret tags:\n${formatTagList(oldTags)}`);
    }

    return paragraphs(sections);
}

class TagListCommand {
    static defaultLimit = TagManager.defaultListLimit;

    static info = {
        name: "list",
        parent: "tag",
        subcommand: true,
        args: "[user] [--page <num>] [--limit <num>] [--all]",
        description: "List all tags registered under your account, or under another specified user's account.",
        usage: "Omit the user for your tags or use me, self, a name, mention or ID. Quote names containing spaces.",
        arguments: [
            ...Paginator.getArguments(),
            {
                name: "userName",
                kind: "positional",
                index: 0
            }
        ]
    };

    async handler(ctx) {
        const { target: user, error } = await UserCommandUtil.resolve(ctx, ctx.arg("userName"), { defaultSelf: true });

        if (error) {
            return fmt`${configEmoji("warn")} ${error}`;
        }

        const userSubject = user.isSelf ? "You have" : fmt`User ${code(user.username)} has`,
            header = fmt`${configEmoji("info")} ${userSubject} the following tags:`;

        let emptyMessage;

        if (user.isSelf) {
            const usage = this.getSubcmd("dump").formatArgsHelp("").render(false);
            emptyMessage = fmt`${configEmoji("info")} You don't have any tags. If you want to see the list of all available tags, use ${code(usage)}.`;
        } else {
            emptyMessage = fmt`${configEmoji("info")} ${userSubject} ${bold("no")} tags.`;
        }

        const view = new PageView({
            defaultLimit: TagListCommand.defaultLimit,
            fetch: page => getClient().tagManager.list({ user: user.id }, page),
            render: (items, { page, pageSize, totalCount }) => {
                const offset = (page - 1) * pageSize,
                    description = formatTagList(items, offset);

                const footer = { text: `${totalCount} total tag${Util.s(totalCount)}` };

                const embed = { description, footer };
                return ReplyView.withEmbed(header, embed);
            },
            emptyMessage,
            dumpHeader: header,
            formatDump: formatFullTags,
            filename: "tags.txt"
        });

        return await view.send(ctx);
    }
}

export default TagListCommand;
