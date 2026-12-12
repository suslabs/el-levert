import { TimestampStyles } from "discord.js";

import { getEmoji } from "../../../client/clientInstance.js";

import TextValues from "../TextValues.js";

import DateUtil from "../../../util/date/DateUtil.js";
import ObjectUtil from "../../../util/ObjectUtil.js";

import UtilError from "../../../errors/UtilError.js";

/** @import { TextValue } from "../FormattedText.js" */
/** @import TextFormatter from "../TextFormatter.js" */

class DiscordTextValues {
    /**
     * @param {number|Date} value
     * @param {import("discord.js").TimestampStylesString} [style]
     */
    static timestamp(value, style) {
        if (typeof style !== "undefined" && !DiscordTextValues._timestampStyles.has(style)) {
            throw new UtilError("Invalid timestamp style", style);
        }

        return { ms: TextValues.dateMs(value), style };
    }

    static emitTimestamp(data, out) {
        out.literal(DateUtil.formatDate(data.ms));
    }

    /**
     * @param {TextFormatter} formatter
     * @param {string} id
     * @param {TextValue} [label]
     */
    static userMention(formatter, id, label) {
        return DiscordTextValues._mention(formatter, id, label, "@");
    }

    /**
     * @param {TextFormatter} formatter
     * @param {string} id
     * @param {TextValue} [label]
     */
    static roleMention(formatter, id, label) {
        return DiscordTextValues._mention(formatter, id, label, "@");
    }

    /**
     * @param {TextFormatter} formatter
     * @param {string} id
     * @param {TextValue} [label]
     */
    static channelMention(formatter, id, label) {
        return DiscordTextValues._mention(formatter, id, label, "#");
    }

    static emitMention(data, out) {
        out.value(data.label);
    }

    /**
     * @param {string} name
     * @param {string} id
     */
    static commandMention(name, id) {
        if (typeof name !== "string" || !DiscordTextValues._commandNameRegex.test(name)) {
            throw new UtilError("Invalid command mention name", name);
        }

        return { name, id: DiscordTextValues._snowflake(id) };
    }

    static emitCommand(data, out) {
        out.literal(`/${data.name}`);
    }

    /**
     * @param {string} value
     * @param {string} [id]
     * @param {{animated?: boolean}} [options]
     */
    static emoji(value, id, options) {
        if (typeof value !== "string") {
            throw new UtilError("Emoji must be a string", value);
        } else if (typeof id === "undefined") {
            return DiscordTextValues._parseEmoji(value);
        }

        options = ObjectUtil.guaranteeObject(options);

        const animated = options.animated ?? false;

        if (!DiscordTextValues._emojiNameRegex.test(value)) {
            throw new UtilError("Invalid custom emoji name", value);
        } else if (typeof animated !== "boolean") {
            throw new UtilError("Invalid custom emoji animation option", animated);
        }

        return { name: value, id: DiscordTextValues._snowflake(id), animated };
    }

    /** @param {string} name */
    static configEmoji(name) {
        return DiscordTextValues.emoji(getEmoji(name));
    }

    static emitEmoji(data, out) {
        out.literal(data.text ?? `:${data.name}:`);
    }

    static _timestampStyles = new Set(Object.values(TimestampStyles));
    static _commandNameRegex = /^[\p{L}\p{N}_-]{1,32}(?: [\p{L}\p{N}_-]{1,32}){0,2}$/u;
    static _emojiNameRegex = /^\w{2,32}$/;
    static _customEmojiRegex = /^<(a?):(\w+):(\d+)>$/;
    static _snowflakeRegex = /^[1-9]\d{0,19}$/;

    static _parseEmoji(value) {
        const match = DiscordTextValues._customEmojiRegex.exec(value);

        if (match !== null) {
            const [, flag, name, id] = match;

            if (DiscordTextValues._emojiNameRegex.test(name) && DiscordTextValues._snowflakeRegex.test(id)) {
                return { name, id, animated: flag === "a" };
            }
        }

        return { text: value };
    }

    static _snowflake(id) {
        if (typeof id !== "string" || !DiscordTextValues._snowflakeRegex.test(id)) {
            throw new UtilError("Invalid Discord identifier", id);
        }

        return id;
    }

    static _mention(formatter, id, label, prefix) {
        id = DiscordTextValues._snowflake(id);
        label = typeof label === "undefined" ? prefix + id : formatter.inline(label);

        return { id, label };
    }
}

export default DiscordTextValues;
