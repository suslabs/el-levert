import { codeBlock, formatEmoji, inlineCode, time } from "discord.js";

import TextFormat from "../TextFormat.js";
import { TextFormats } from "../TextFormats.js";
import DiscordTextWriter from "./DiscordTextWriter.js";
import TextLayout from "../TextLayout.js";
import TableText from "../table/TableText.js";

import Util from "../../../util/Util.js";

class DiscordTextFormat extends TextFormat {
    static $name = TextFormats.discord;

    static operations = Object.freeze({
        ...DiscordTextFormat._styleOperations({
            spoiler: "||",
            strike: "~~",
            underline: "__",
            bold: "**",
            italic: "*"
        }),
        code: DiscordTextFormat._code,
        codeBlock: DiscordTextFormat._codeBlock,
        heading: DiscordTextFormat._heading,
        subtext: DiscordTextFormat._subtext,
        quote: DiscordTextFormat._quote,
        list: DiscordTextFormat._list,
        link: DiscordTextFormat._link,
        url: DiscordTextFormat._url,
        timestamp: DiscordTextFormat._timestamp,
        userMention: DiscordTextFormat._userMention,
        roleMention: DiscordTextFormat._roleMention,
        channelMention: DiscordTextFormat._channelMention,
        commandMention: DiscordTextFormat._commandMention,
        emoji: DiscordTextFormat._emoji,
        configEmoji: DiscordTextFormat._emoji,
        table: DiscordTextFormat._table
    });

    createWriter(binding, limit) {
        return new DiscordTextWriter(binding, limit);
    }

    writeLiteral(text, atLineStart) {
        let angleOpen = false;

        return text.replace(
            DiscordTextFormat._literalRegex,
            (match, url, line, spaces, marker, digits, punct, offset) => {
                if (typeof url !== "undefined") {
                    return match;
                } else if (typeof line !== "undefined") {
                    if (offset === 0 && Util.empty(line) && !atLineStart) {
                        return match;
                    }

                    const prefix = typeof digits === "undefined" ? "\\" + marker : digits + "\\" + punct;
                    return line + spaces + prefix;
                }

                switch (match) {
                    case "<":
                        angleOpen = true;
                        return "\\<";
                    case ">": {
                        const escape = angleOpen;
                        angleOpen = false;
                        return escape ? "\\>" : ">";
                    }
                    case "|":
                        return DiscordTextFormat._escapePipe(text, offset);
                    default:
                        return "\\" + match;
                }
            }
        );
    }

    static _mentions = Object.freeze(["everyone", "here"]);
    static _literalRegex = DiscordTextFormat._buildLiteralRegex();
    static _inlineCodeBreakRegex = /[\x60\r\n]/;
    static _codeBlockFenceRegex = /\x60\x60(?=\x60)/g;
    static _emojiShortcodeRegex = /^:\w+:$/;

    static _buildLiteralRegex() {
        const urlChar = String.raw`[^\s<>[\](){}\x60*|\\]`,
            urlParens = `\\((?:${urlChar}|\\(${urlChar}*\\))*\\)`,
            url = `(https?:\\/\\/(?:${urlChar}|${urlParens})+)`;

        const lineEnd = String.raw` \t\r\n`,
            line = `(^|\\n)([ \\t]*)(?:([#>+-])(?=[>#${lineEnd}]|$)|([0-9]+)([.)])(?=[${lineEnd}]|$))`;

        const mentions = `@(?:${DiscordTextFormat._mentions.join("|")})`,
            escaped = String.raw`[\\\x60*_~|[\]<>]`;

        return new RegExp([url, line, mentions, escaped].join("|"), "g");
    }

    static _escapePipe(text, i) {
        const prev = text[i - 1],
            next = text[i + 1];

        if (typeof prev === "undefined" || typeof next === "undefined") {
            return "\\|";
        }

        return prev === "|" || next === "|" ? "\\|" : "|";
    }

    static _styleOperations(markers) {
        return Object.fromEntries(
            Object.entries(markers).map(([name, marker], order) => {
                const style = { open: marker, close: marker, order };
                return [name, (value, out) => out.style(style, value)];
            })
        );
    }

    static _code(value, out) {
        if (DiscordTextFormat._inlineCodeBreakRegex.test(value)) {
            out.literal(value);
        } else {
            out.syntax(inlineCode(value));
        }
    }

    static _escapeCodeBlock(value) {
        return value.replace(DiscordTextFormat._codeBlockFenceRegex, "\x60\x60\u200b");
    }

    static _codeBlock(data, out) {
        const language = data.language,
            value = DiscordTextFormat._escapeCodeBlock(data.value);

        const block = typeof language === "undefined" ? codeBlock(value) : codeBlock(language, value);
        out.syntax(block);
    }

    static _heading(data, out) {
        out.syntax("#".repeat(data.level) + " ");
        out.value(data.value);
    }

    static _subtext(value, out) {
        out.syntax("-# ");
        out.value(value);
    }

    static _quote(value, out) {
        out.prefix("> ", "> ", () => out.value(value), { blank: true });
    }

    static _list(data, out) {
        TextLayout.emitList(data, out, 2);
    }

    static _link(data, out) {
        out.atomic(() => {
            out.syntax("[");
            out.singleLine(data.label);
            out.syntax(`](${DiscordTextFormat._destination(data.url)})`);
        });
    }

    static _url(data, out) {
        const url = DiscordTextFormat._destination(data.url);
        out.syntax(data.preview ? url : `<${url}>`);
    }

    static _destination(url) {
        return url.replaceAll("(", "%28").replaceAll(")", "%29");
    }

    static _timestamp(data, out) {
        out.syntax(time(Math.floor(data.ms / 1000), data.style));
    }

    static _userMention(data, out) {
        out.syntax(`<@${data.id}>`);
    }

    static _roleMention(data, out) {
        out.syntax(`<@&${data.id}>`);
    }

    static _channelMention(data, out) {
        out.syntax(`<#${data.id}>`);
    }

    static _commandMention(data, out) {
        out.syntax(`</${data.name}:${data.id}>`);
    }

    static _emoji(data, out) {
        if (typeof data.id !== "undefined") {
            out.syntax(formatEmoji(data));
        } else if (DiscordTextFormat._emojiShortcodeRegex.test(data.text)) {
            out.syntax(data.text);
        } else {
            out.literal(data.text);
        }
    }

    static _table(data, out) {
        const value = TableText.draw(data, out);

        if (!Util.empty(value)) {
            DiscordTextFormat._codeBlock({ value, language: data.language }, out);
        }
    }
}

export default DiscordTextFormat;
