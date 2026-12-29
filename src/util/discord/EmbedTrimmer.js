import EmbedDescription from "../../client/reply/EmbedDescription.js";
import EmbedLimits from "./EmbedLimits.js";
import EmbedMeasurer from "./EmbedMeasurer.js";

import Util from "../Util.js";
import ObjectUtil from "../ObjectUtil.js";

const EmbedTrimmer = Object.freeze({
    _deductText: (budget, text) => {
        budget.chars -= Util.countChars(text);

        if (budget.lines !== null) {
            budget.lines -= Util.countLines(text);
        }
    },

    _trimText: (text, maxChars, budget) => {
        const trimmed = Util.trimString(text, Math.min(maxChars, budget.chars), budget.lines, { tight: true });

        if (!Util.empty(trimmed)) {
            EmbedTrimmer._deductText(budget, trimmed);
        }

        return trimmed;
    },

    _trimChrome: (embedData, budget) => {
        if (embedData.author?.name != null) {
            const name = EmbedTrimmer._trimText(embedData.author.name, EmbedLimits.author, budget);

            if (Util.empty(name)) {
                delete embedData.author;
            } else if (name !== embedData.author.name) {
                embedData.author = { ...embedData.author, name };
            }
        }

        if (embedData.title != null) {
            const title = EmbedTrimmer._trimText(embedData.title, EmbedLimits.title, budget);

            if (Util.empty(title)) {
                delete embedData.title;
            } else {
                embedData.title = title;
            }
        }

        if (embedData.footer?.text != null) {
            const text = EmbedTrimmer._trimText(embedData.footer.text, EmbedLimits.footer, budget);

            if (Util.empty(text)) {
                delete embedData.footer;
            } else if (text !== embedData.footer.text) {
                embedData.footer = { ...embedData.footer, text };
            }
        }

        if (EmbedMeasurer.hasTimestamp(embedData) && Util.empty(embedData.footer?.text) && budget.lines !== null) {
            if (budget.lines >= 1) {
                budget.lines--;
            } else {
                delete embedData.timestamp;
            }
        }
    },

    _trimDescription: (embedData, budget, options, tight) => {
        if (embedData.description == null) {
            return;
        }

        const descCharLimit = Math.min(EmbedLimits.description, budget.chars);

        let description;

        if (embedData.description instanceof EmbedDescription) {
            description = embedData.description.trim(descCharLimit, budget.lines, options);
        } else {
            description = Util.trimString(embedData.description, descCharLimit, budget.lines, {
                ...options,
                tight
            });
        }

        if (Util.overSizeLimits(description, descCharLimit, budget.lines)) {
            description = Util.trimString(description, descCharLimit, budget.lines, { tight: true });
        }

        if (Util.empty(description)) {
            delete embedData.description;
        } else {
            embedData.description = description;
            EmbedTrimmer._deductText(budget, description);
        }
    },

    _trimFields: (embedData, budget) => {
        if (Util.empty(embedData.fields)) {
            return;
        }

        const fields = [];

        let inlineCount = 0,
            rowLines = 0;

        for (const field of embedData.fields.slice(0, EmbedLimits.fields)) {
            if (budget.chars <= 0) {
                break;
            }

            const sameRow = field.inline && inlineCount > 0 && inlineCount < EmbedMeasurer.maxInlineFieldsPerRow;

            let lineLimit = budget.lines;

            if (lineLimit !== null && sameRow) {
                lineLimit += rowLines;
            }

            const name = Util.trimString(field.name, EmbedLimits.fieldName, lineLimit, { tight: true }),
                nameChars = Util.countChars(name),
                nameLines = Util.countLines(name);

            if (Util.empty(name) || nameChars >= budget.chars) {
                break;
            } else if (lineLimit !== null && nameLines >= lineLimit) {
                break;
            }

            const valCharLimit = Math.min(EmbedLimits.fieldValue, budget.chars - nameChars),
                valLineLimit = lineLimit === null ? null : lineLimit - nameLines;

            const value = Util.trimString(field.value, valCharLimit, valLineLimit, { tight: true });

            if (Util.empty(value)) {
                break;
            }

            const changed = name !== field.name || value !== field.value;

            fields.push(changed ? { ...field, name, value } : field);
            budget.chars -= nameChars + Util.countChars(value);

            if (budget.lines !== null) {
                const height = nameLines + Util.countLines(value);

                if (sameRow) {
                    budget.lines -= Math.max(0, height - rowLines);
                    rowLines = Math.max(rowLines, height);
                    inlineCount++;
                } else {
                    budget.lines -= height;
                    rowLines = height;
                    inlineCount = field.inline ? 1 : 0;
                }
            }

            if (changed) {
                break;
            }
        }

        if (Util.empty(fields)) {
            delete embedData.fields;
        } else {
            embedData.fields = fields;
        }
    },

    trim: (embed, charLimit, lineLimit, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const maxTotal = options.maxTotal ?? EmbedLimits.total,
            tight = options.tight ?? true;

        charLimit = charLimit != null ? Math.min(charLimit, maxTotal) : maxTotal;

        const embedData = { ...EmbedMeasurer.getEmbedData(embed) };

        const budget = {
            chars: Util.clamp(charLimit, 0),
            lines: lineLimit != null ? Util.clamp(lineLimit, 0) : null
        };

        EmbedTrimmer._trimChrome(embedData, budget);
        EmbedTrimmer._trimDescription(embedData, budget, options, tight);
        EmbedTrimmer._trimFields(embedData, budget);

        return embedData;
    }
});

export default EmbedTrimmer;
