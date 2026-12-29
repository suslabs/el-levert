import MessageLimitTypes from "../MessageLimitTypes.js";

import { fmt, configEmoji } from "../../../structures/text/format.js";
import FormattedText from "../../../structures/text/FormattedText.js";

import Util from "../../../util/Util.js";
import ArrayUtil from "../../../util/ArrayUtil.js";
import DiscordUtil from "../../../util/DiscordUtil.js";

const ContentLimiter = Object.freeze({
    plainContent: source => {
        if (Array.isArray(source)) {
            const parts = source.map(part => FormattedText.materialize(part, false));
            return ArrayUtil.compactStrings(parts).join("\n");
        }

        return source.render(false);
    },

    formatOversized: (oversized, limits) => {
        const [chars, lines] = oversized;

        if (chars !== null) {
            return fmt(true)`${configEmoji("warn")} Content is too long. (${chars} / ${limits.chars})`;
        } else if (lines !== null) {
            return fmt(true)`${configEmoji("warn")} Content has too many newlines. (${lines} / ${limits.lines})`;
        }

        return fmt(true)`${configEmoji("warn")} Content is too long.`;
    },

    apply: (content, limits, limitType, source = null) => {
        if (content == null) {
            return { content: null, overflow: null, error: null };
        }

        if (limitType === MessageLimitTypes.none) {
            return {
                content: DiscordUtil.escapeMassMentions(content),
                overflow: null,
                error: null
            };
        }

        const raw = content;

        let oversized = Util.overSizeLimits(content, limits.chars, limits.lines);

        if (!oversized) {
            content = DiscordUtil.escapeMassMentions(content);

            if (content === raw) {
                return { content, overflow: null, error: null };
            }

            oversized = Util.overSizeLimits(content, limits.chars, limits.lines);

            if (!oversized) {
                return { content, overflow: null, error: null };
            }
        }

        switch (limitType) {
            case MessageLimitTypes.default:
            case MessageLimitTypes.file: {
                const data = source === null ? raw : ContentLimiter.plainContent(source);

                return {
                    content: null,
                    overflow: { data, name: "message.txt" },
                    error: null
                };
            }

            case MessageLimitTypes.error:
                return {
                    content: null,
                    overflow: null,
                    error: ContentLimiter.formatOversized(oversized, limits)
                };

            case MessageLimitTypes.trim: {
                let trimmed = Util.trimString(content, limits.chars, limits.lines, {
                    tight: true,
                    oversized
                });

                if (content === raw) {
                    trimmed = DiscordUtil.escapeMassMentions(trimmed);

                    const charLimit = limits.chars ?? DiscordUtil.msgCharLimit;

                    if (trimmed.length > charLimit) {
                        trimmed = Util.trimString(trimmed, charLimit, null, { tight: true });
                    }
                }

                return { content: trimmed, overflow: null, error: null };
            }
        }

        return { content, overflow: null, error: null };
    }
});

export default ContentLimiter;
