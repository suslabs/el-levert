import EmbedDescription from "../../client/reply/EmbedDescription.js";
import EmbedLimits from "./EmbedLimits.js";

import EmbedCountAreas from "../EmbedCountAreas.js";
import CountTypes from "../CountTypes.js";

import Util from "../Util.js";
import ArrayUtil from "../ArrayUtil.js";
import TypeTester from "../TypeTester.js";
import ObjectUtil from "../ObjectUtil.js";

import UtilError from "../../errors/UtilError.js";

const EmbedMeasurer = Object.freeze({
    maxInlineFieldsPerRow: 3,

    getEmbedData: embed => {
        return embed?.data ?? embed;
    },

    getDescriptionText: embedData => {
        const desc = embedData.description;
        return desc instanceof EmbedDescription ? desc.toString() : desc;
    },

    hasTimestamp: embedData => {
        return typeof embedData.timestamp === "string" ? !Util.empty(embedData.timestamp) : embedData.timestamp != null;
    },

    isEmpty: embed => {
        const data = EmbedMeasurer.getEmbedData(embed);

        if (data == null) {
            return true;
        }

        const description = EmbedMeasurer.getDescriptionText(data);

        return (
            Util.empty(data.title) &&
            Util.empty(description) &&
            Util.empty(data.fields) &&
            Util.empty(data.author?.name) &&
            Util.empty(data.footer?.text) &&
            Util.empty(data.image?.url) &&
            Util.empty(data.thumbnail?.url) &&
            !EmbedMeasurer.hasTimestamp(data)
        );
    },

    _resolveAreas: countAreas => {
        if (countAreas === EmbedCountAreas.all) {
            return Array.from(EmbedCountAreas.valid);
        }

        return ArrayUtil.guaranteeArray(countAreas).map(area =>
            TypeTester.normalizeEnum(area, EmbedCountAreas, "count areas", UtilError)
        );
    },

    _measureFields: (embedFields, count, countType) => {
        const fields = [];

        let total = 0,
            inlineCount = 0,
            rowLines = 0;

        for (const field of embedFields) {
            const name = count(field.name),
                value = count(field.value);

            let fieldTotal;

            if (countType === CountTypes.lines) {
                const height = name + value;

                if (field.inline && inlineCount > 0 && inlineCount < EmbedMeasurer.maxInlineFieldsPerRow) {
                    fieldTotal = Math.max(0, height - rowLines);
                    rowLines = Math.max(rowLines, height);
                    inlineCount++;
                } else {
                    fieldTotal = height;
                    rowLines = height;
                    inlineCount = field.inline ? 1 : 0;
                }
            } else {
                fieldTotal = name + value;
            }

            fields.push({ name, value, total: fieldTotal });
            total += fieldTotal;
        }

        return { fields, total };
    },

    getComponentsSize: (embed, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const countType = options.count ?? CountTypes.chars,
            countAreas = EmbedMeasurer._resolveAreas(options.areas ?? EmbedCountAreas.all),
            countURLs = options.urls ?? false;

        const embedData = EmbedMeasurer.getEmbedData(embed);

        if (embedData == null) {
            return {
                title: 0,
                description: 0,
                author: 0,
                footer: 0,
                timestamp: 0,
                fields: [],
                total: 0
            };
        }

        const count = Util._countFunc(countType);

        const hasContent = countAreas.includes(EmbedCountAreas.content),
            hasBody = countAreas.includes(EmbedCountAreas.body),
            hasDetails = countAreas.includes(EmbedCountAreas.details),
            hasFields = countAreas.includes(EmbedCountAreas.fields);

        let title = 0,
            description = 0;

        if (hasContent || hasBody) {
            const descText = EmbedMeasurer.getDescriptionText(embedData);

            if (hasContent) {
                title = count(embedData.title);
            }

            description = count(descText);
        }

        let author = 0,
            footer = 0,
            timestamp = 0;

        let urls = null;

        if (hasDetails) {
            author = count(embedData.author?.name);
            footer = count(embedData.footer?.text);

            if (
                countType === CountTypes.lines &&
                EmbedMeasurer.hasTimestamp(embedData) &&
                Util.empty(embedData.footer?.text)
            ) {
                timestamp = 1;
            }

            if (countType === CountTypes.chars && countURLs) {
                urls = {
                    url: count(embedData.url),
                    thumbnail: count(embedData.thumbnail?.url),
                    image: count(embedData.image?.url),
                    authorIcon: count(embedData.author?.icon_url),
                    authorUrl: count(embedData.author?.url),
                    footerIcon: count(embedData.footer?.icon_url)
                };
            }
        }

        let fields = [],
            fieldsSize = 0;

        if (hasFields && !Util.empty(embedData.fields)) {
            ({ fields, total: fieldsSize } = EmbedMeasurer._measureFields(embedData.fields, count, countType));
        }

        const urlSize = urls === null ? 0 : ArrayUtil.sum(Object.values(urls)),
            total = title + description + author + footer + timestamp + urlSize + fieldsSize;

        const res = {
            title,
            description,
            author,
            footer,
            timestamp,
            fields,
            total
        };

        if (urls !== null) {
            res.urls = urls;
        }

        return res;
    },

    getSize: (embed, options) => {
        return EmbedMeasurer.getComponentsSize(embed, options).total;
    },

    checkLimits: (embed, limits, options) => {
        if (embed == null) {
            return false;
        }

        options = ObjectUtil.guaranteeObject(options);

        limits = {
            ...EmbedLimits,
            ...ObjectUtil.guaranteeObject(limits)
        };

        const totalLimit = limits.total ?? limits.charLimit ?? EmbedLimits.total,
            lineLimit = limits.totalLines ?? limits.lineLimit ?? limits.lines ?? null;

        const components = EmbedMeasurer.getComponentsSize(embed, {
            ...options,
            count: CountTypes.chars
        });

        const embedData = EmbedMeasurer.getEmbedData(embed),
            rawFields = embedData.fields ?? [];

        const oversized = {};

        if (limits.fields != null && rawFields.length > limits.fields) {
            oversized.fieldsCount = [rawFields.length, limits.fields];
        }

        const oversizedFields = [];

        for (const [i, fieldSize] of components.fields.entries()) {
            const fieldViolations = {};

            if (limits.fieldName != null && fieldSize.name > limits.fieldName) {
                fieldViolations.name = [fieldSize.name, limits.fieldName];
            }

            if (limits.fieldValue != null && fieldSize.value > limits.fieldValue) {
                fieldViolations.value = [fieldSize.value, limits.fieldValue];
            }

            if (!Util.empty(fieldViolations)) {
                oversizedFields.push({
                    index: i,
                    ...fieldViolations
                });
            }
        }

        if (!Util.empty(oversizedFields)) {
            oversized.fields = oversizedFields;
        }

        if (limits.title != null && components.title > limits.title) {
            oversized.title = [components.title, limits.title];
        }

        if (limits.description != null && components.description > limits.description) {
            oversized.description = [components.description, limits.description];
        }

        if (limits.author != null && components.author > limits.author) {
            oversized.author = [components.author, limits.author];
        }

        if (limits.footer != null && components.footer > limits.footer) {
            oversized.footer = [components.footer, limits.footer];
        }

        if (totalLimit != null && components.total > totalLimit) {
            oversized.total = [components.total, totalLimit];
        }

        if (lineLimit !== null) {
            const lineComponents = EmbedMeasurer.getComponentsSize(embed, {
                ...options,
                count: CountTypes.lines
            });

            if (lineComponents.total > lineLimit) {
                oversized.totalLines = [lineComponents.total, lineLimit];
            }
        }

        return Util.empty(oversized) ? false : oversized;
    },

    overSizeLimit: (embed, charLimit, lineLimit, options) => {
        if (embed == null) {
            return false;
        }

        options = ObjectUtil.guaranteeObject(options);

        let overChars = null,
            overLines = null;

        if (charLimit != null) {
            const count = EmbedMeasurer.getSize(embed, {
                ...options,
                count: CountTypes.chars
            });

            if (count > charLimit) {
                overChars = count;
            }
        }

        if (lineLimit != null) {
            const count = EmbedMeasurer.getSize(embed, {
                ...options,
                count: CountTypes.lines
            });

            if (count > lineLimit) {
                overLines = count;
            }
        }

        if (overChars !== null || overLines !== null) {
            return [overChars, overLines];
        } else {
            return false;
        }
    }
});

export default EmbedMeasurer;
