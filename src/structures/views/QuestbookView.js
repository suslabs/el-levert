import ListDetail from "./ListDetail.js";
import ReplyView from "./ReplyView.js";
import AttachmentComponent from "../components/AttachmentComponent.js";
import ContentComponent from "../components/ContentComponent.js";
import EmbedComponent from "../components/EmbedComponent.js";

import PackModes from "../PackModes.js";

import { getClient } from "../../LevertClient.js";

import {
    fmt,
    bold,
    code,
    configEmoji,
    heading,
    list,
    number,
    paragraphs,
    richBlock,
    TextFormats
} from "../text/format.js";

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
            return fmt`${configEmoji("info")} Found ${bold("no")} quests matching ${bold(query)}.`;
        } else if (Util.single(quests)) {
            return this.renderDetail(Util.first(quests));
        }

        const usage = code(`${command} <id>`),
            header = fmt`${configEmoji("info")} Found ${bold(number(quests.length))} quests.`,
            caption = fmt`${header} Click one or use ${usage}:`;

        return await new ListDetail({
            items: quests,
            renderItem: quest => this.renderDetail(quest),
            getLabel: quest => quest.id,
            render: items => this._renderList(items, caption),

            dumpHeader: header,
            formatDump: () => list(quests.map(QuestbookView._formatLine)),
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
                .map(prereq => fmt`${bold(prereq.id)}: ${prereq.title}`)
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
                    value: list(requires.lines).render(true, DiscordUtil.embedLimits.fieldValue)
                }
            ];
        }

        const detail = new ReplyView([new EmbedComponent(embed)]);
        const { view, oversized } = getClient().replyDelivery.renderer.inspectEmbeds(detail, false);

        if (oversized) {
            return this._renderFile(title, body, requires);
        }

        return view;
    }

    static _formatLine(quest) {
        return fmt`${bold(quest.id)}: ${quest.title} (${quest.chapter})`;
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
        const embed = {
            description: list(items.map(QuestbookView._formatLine)),
            footer: { text: this.footer }
        };

        return ReplyView.withEmbed(caption, embed);
    }

    _renderFile(title, body, requires) {
        const sections = [heading(title), richBlock(TextFormats.discord, body)];

        if (!Util.empty(requires.lines)) {
            sections.push(fmt`${heading(requires.name, 2)}\n${list(requires.lines)}`);
        }

        const content = fmt`${bold(title)}\n${this.footer}`,
            exportText = fmt(true)`${paragraphs(sections)}\n`;

        return new ReplyView([new ContentComponent(content), AttachmentComponent.fromText(exportText, "quest.md")]);
    }
}

export default QuestbookView;
