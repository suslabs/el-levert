import EmbedDescription from "../EmbedDescription.js";

import MessageLimitTypes from "../MessageLimitTypes.js";
import EmbedCountAreas from "../../../util/EmbedCountAreas.js";
import CountTypes from "../../../util/CountTypes.js";

import { fmt, configEmoji } from "../../../structures/text/format.js";

import Util from "../../../util/Util.js";
import DiscordUtil from "../../../util/DiscordUtil.js";
import EmbedLimits from "../../../util/discord/EmbedLimits.js";
import EmbedMeasurer from "../../../util/discord/EmbedMeasurer.js";
import EmbedTrimmer from "../../../util/discord/EmbedTrimmer.js";

const EmbedLimiter = Object.freeze({
    inspect: (embeds, limits) => {
        if (Util.empty(embeds)) {
            return false;
        }

        const totals = { count: 0, chars: 0, lines: 0 };

        for (const embed of embeds) {
            const prepared = EmbedLimiter._prepareEmbed(embed),
                check = EmbedLimiter._checkEmbed(prepared, limits, totals);

            if (check.failed) {
                return true;
            }

            totals.count++;
            totals.chars = check.nextChars;
            totals.lines = check.nextLines;
        }

        return false;
    },

    apply: (embeds, limits, limitType) => {
        if (limitType === MessageLimitTypes.trim) {
            return EmbedLimiter._applyTrim(embeds, limits);
        }

        const newEmbeds = [],
            overflow = [];

        const totals = { count: 0, chars: 0, lines: 0 };

        for (const [i, embed] of embeds.entries()) {
            const n = Util.single(embeds) ? "" : ` ${i + 1}`;

            const prepared = EmbedLimiter._prepareEmbed(embed),
                check = EmbedLimiter._checkEmbed(prepared, limits, totals);

            if (!check.failed) {
                newEmbeds.push(prepared);
                totals.count++;
                totals.chars = check.nextChars;
                totals.lines = check.nextLines;
            } else if (limitType === MessageLimitTypes.file) {
                overflow.push({
                    data: DiscordUtil.stringifyEmbed(prepared),
                    name: `embed${n}.txt`
                });
            } else {
                const error = EmbedLimiter._formatFailure(check, limits, n);
                return { embeds: null, overflow: [], error };
            }
        }

        return { embeds: newEmbeds, overflow, error: null };
    },

    _oversizedRules: [
        {
            key: "fieldsCount",
            message: "has too many fields."
        },
        {
            key: "fields",
            resolve: fields => {
                const field = Util.first(fields);

                if (field.value != null) {
                    return [`field ${field.index + 1} value is too long.`, field.value];
                } else if (field.name != null) {
                    return [`field ${field.index + 1} name is too long.`, field.name];
                } else {
                    return null;
                }
            }
        },
        {
            key: "title",
            message: "title is too long."
        },
        {
            key: "description",
            message: "description is too long."
        },
        {
            key: "author",
            message: "author name is too long."
        },
        {
            key: "footer",
            message: "footer text is too long."
        },
        {
            key: "totalLines",
            message: "has too many newlines."
        },
        {
            key: "total",
            message: "is too long."
        }
    ],

    _prepareEmbed: embed => {
        if (embed.description instanceof EmbedDescription) {
            return { ...embed, description: embed.description.toString() };
        }

        return embed;
    },

    _checkEmbed: (embed, limits, totals) => {
        const oversized = EmbedMeasurer.checkLimits(
            embed,
            {
                total: limits.chars,
                totalLines: limits.lines
            },
            {
                areas: EmbedCountAreas.all
            }
        );

        const nextChars = totals.chars + EmbedMeasurer.getSize(embed, { count: CountTypes.chars }),
            nextLines =
                limits.lines === null ? 0 : totals.lines + EmbedMeasurer.getSize(embed, { count: CountTypes.lines });

        const overCount = totals.count >= EmbedLimits.maxEmbeds,
            overTotalChars = nextChars > EmbedLimits.total,
            overTotalLines = limits.lines !== null && nextLines > limits.lines;

        const failed = Boolean(oversized) || overCount || overTotalChars || overTotalLines;

        return {
            oversized,
            overCount,
            overTotalChars,
            overTotalLines,
            nextChars,
            nextLines,
            failed
        };
    },

    _resolveOversized: oversized => {
        for (const rule of EmbedLimiter._oversizedRules) {
            const data = oversized[rule.key];

            if (Util.empty(data)) {
                continue;
            }

            if (typeof rule.resolve === "function") {
                const res = rule.resolve(data);

                if (res !== null) {
                    return res;
                }
            } else {
                return [rule.message, data];
            }
        }

        return ["is too long.", null];
    },

    _formatEmbedOversized: (oversized, n = "") => {
        const [message, stats] = EmbedLimiter._resolveOversized(oversized);

        if (stats !== null) {
            const [count, limit] = stats;
            return fmt(true)`${configEmoji("warn")} Embed${n} ${message} (${count} / ${limit})`;
        } else {
            return fmt(true)`${configEmoji("warn")} Embed${n} ${message}`;
        }
    },

    _formatCountOversized: maxCount => {
        return fmt(true)`${configEmoji("warn")} A message can contain at most ${maxCount} embeds.`;
    },

    _formatTotalCharsOversized: (total, maxTotal) => {
        return fmt(true)`${configEmoji("warn")} Embeds are too long together. (${total} / ${maxTotal})`;
    },

    _formatTotalLinesOversized: (total, maxLines) => {
        return fmt(true)`${configEmoji("warn")} Embeds have too many newlines together. (${total} / ${maxLines})`;
    },

    _formatFailure: (check, limits, n) => {
        if (check.overCount) {
            return EmbedLimiter._formatCountOversized(EmbedLimits.maxEmbeds);
        } else if (check.oversized) {
            return EmbedLimiter._formatEmbedOversized(check.oversized, n);
        } else if (check.overTotalChars) {
            return EmbedLimiter._formatTotalCharsOversized(check.nextChars, EmbedLimits.total);
        } else if (check.overTotalLines) {
            return EmbedLimiter._formatTotalLinesOversized(check.nextLines, limits.lines);
        } else {
            return fmt(true)`${configEmoji("warn")} Embed${n} is too long.`;
        }
    },

    _trimEmbed: (embed, limits, totals, n) => {
        if (totals.count >= EmbedLimits.maxEmbeds) {
            return {
                embed: null,
                chars: 0,
                lines: 0,
                error: EmbedLimiter._formatCountOversized(EmbedLimits.maxEmbeds)
            };
        }

        const remainingChars = EmbedLimits.total - totals.chars,
            remainingLines = limits.lines === null ? null : limits.lines - totals.lines,
            charLimit = limits.chars === null ? remainingChars : Math.min(limits.chars, remainingChars);

        const wasEmpty = EmbedMeasurer.isEmpty(embed);

        const prepared = EmbedTrimmer.trim(embed, charLimit, remainingLines, {
            maxTotal: remainingChars,
            tight: true
        });

        if (EmbedMeasurer.isEmpty(prepared)) {
            if (wasEmpty) {
                return { embed: null, chars: 0, lines: 0, error: null };
            }

            let error;

            if (remainingChars <= 0) {
                const needed = totals.chars + EmbedMeasurer.getSize(embed, { count: CountTypes.chars });
                error = EmbedLimiter._formatTotalCharsOversized(needed, EmbedLimits.total);
            } else if (remainingLines !== null && remainingLines <= 0) {
                const needed = totals.lines + EmbedMeasurer.getSize(embed, { count: CountTypes.lines });
                error = EmbedLimiter._formatTotalLinesOversized(needed, limits.lines);
            } else {
                error = fmt(true)`${configEmoji("warn")} Embed${n} is too long.`;
            }

            return { embed: null, chars: 0, lines: 0, error };
        }

        const chars = EmbedMeasurer.getSize(prepared, { count: CountTypes.chars }),
            lines = limits.lines === null ? 0 : EmbedMeasurer.getSize(prepared, { count: CountTypes.lines });

        return { embed: prepared, chars, lines, error: null };
    },

    _applyTrim: (embeds, limits) => {
        const newEmbeds = [];

        const totals = { count: 0, chars: 0, lines: 0 };

        for (const [i, embed] of embeds.entries()) {
            const n = Util.single(embeds) ? "" : ` ${i + 1}`,
                res = EmbedLimiter._trimEmbed(embed, limits, totals, n);

            if (res.error !== null) {
                return { embeds: null, overflow: [], error: res.error };
            }

            if (res.embed !== null) {
                newEmbeds.push(res.embed);
                totals.count++;
                totals.chars += res.chars;
                totals.lines += res.lines;
            }
        }

        return { embeds: newEmbeds, overflow: [], error: null };
    }
});

export default EmbedLimiter;
