import { bold, escapeMarkdown, inlineCode } from "discord.js";

import ListDetail from "./ListDetail.js";
import ReplyView from "./ReplyView.js";
import AttachmentComponent from "../components/AttachmentComponent.js";
import ContentComponent from "../components/ContentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";

import PackModes from "../PackModes.js";

import { getClient, getEmoji } from "../../LevertClient.js";

import Util from "../../util/Util.js";
import DiscordUtil from "../../util/DiscordUtil.js";

class QuestbookView {
    constructor(book, mode) {
        this.book = book;
        this.mode = mode;
        this.footer = this._formatFooter();
    }

    async reply(ctx, quests, query, command) {
        if (Util.empty(quests)) {
            return `${getEmoji("info")} Found **no** quests matching ${bold(escapeMarkdown(query))}.`;
        } else if (Util.single(quests)) {
            return this.renderDetail(Util.first(quests));
        }

        const usage = inlineCode(`${command} ${this.book.name} <id>`),
            header = `${getEmoji("info")} Found **${Util.formatNumber(quests.length)}** quests.`,
            caption = `${header} Click one or use ${usage}:`;

        return await new ListDetail({
            items: quests,
            renderItem: quest => this.renderDetail(quest),
            getLabel: quest => quest.id,
            render: items => this._renderList(items, caption),

            dumpHeader: header,
            formatDump: () => quests.map(QuestbookView._formatLine).join("\n"),
            filename: "quests.txt"
        }).send(ctx);
    }

    renderDetail(quest) {
        const title = `${quest.title} (${quest.chapter})`,
            body = Util.empty(quest.markdown) ? "No description." : quest.markdown.replace(/\n{3,}/g, "\n\n");

        const requires = {
            name: `Requires (${quest.logic ?? "AND"})`,
            lines: quest.prereqs
                .map(id => this.book.get(id, this.mode))
                .filter(prereq => prereq !== null)
                .map(prereq => `- **${prereq.id}**: ${escapeMarkdown(prereq.title)}`)
        };

        const embed = {
            author: { name: Util.trimString(title, DiscordUtil.embedLimits.author) },
            description: body,
            footer: { text: this.footer }
        };

        if (!Util.empty(requires.lines)) {
            embed.fields = [
                {
                    name: requires.name,
                    value: Util.trimString(requires.lines.join("\n"), DiscordUtil.embedLimits.fieldValue)
                }
            ];
        }

        if (getClient().replyDelivery.renderer.inspectEmbeds({ embeds: [embed] }, false).oversized) {
            return this._renderFile(title, body, requires);
        }

        return new ReplyView([new EmbedComponent(embed)]);
    }

    static _formatLine(quest) {
        return `- **${quest.id}**: ${escapeMarkdown(quest.title)} (${quest.chapter})`;
    }

    _formatFooter() {
        const title =
                this.mode === PackModes.expert
                    ? `${this.book.title} questbook (expert)`
                    : `${this.book.title} questbook`,
            version = this.book.getVersion(this.mode);

        return version === null ? title : `${title} · v${version}`;
    }

    _renderList(items, caption) {
        const embed = { description: items.map(QuestbookView._formatLine).join("\n"), footer: { text: this.footer } };

        return ReplyView.withEmbed(caption, embed);
    }

    _renderFile(title, body, requires) {
        const sections = [`# ${title}`, body];

        if (!Util.empty(requires.lines)) {
            sections.push(`## ${requires.name}\n${requires.lines.join("\n")}`);
        }

        return new ReplyView([
            new ContentComponent(`**${escapeMarkdown(title)}**\n${this.footer}`),
            AttachmentComponent.fromText(`${sections.join("\n\n")}\n`, "quest.md")
        ]);
    }
}

export default QuestbookView;
