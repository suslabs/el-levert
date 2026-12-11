import { EmbedBuilder } from "discord.js";

import Tag from "../../structures/tag/Tag.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, keyValues, paragraphs, timestamp } from "../../structures/text/format.js";

import Util from "../Util.js";
import DiscordUtil from "../DiscordUtil.js";
import ObjectUtil from "../ObjectUtil.js";
import DateUtil from "../date/DateUtil.js";

const RevisionAuditUtil = Object.freeze({
    createDetailResponse: async (detail, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const filePrefix = options.filePrefix ?? "revision",
            titlePrefix = options.titlePrefix ?? "Revision",
            label = options.label ?? "",
            useSubjectIndex = options.perSubject ?? false;

        const { revision, diff } = detail,
            revNum = useSubjectIndex ? (revision.subjectIndex ?? revision.id) : revision.id;

        const actor = await getClient().formatUser(revision.actor);

        let version = options.version ?? null;

        if (version === null) {
            const typeBuf = detail.after?.type ?? detail.before?.type ?? null;

            if (typeBuf !== null) {
                try {
                    version = new Tag({ type: typeBuf }).getVersion();
                } catch (err) {}
            }
        }

        const fields = await Promise.all(
            Object.entries(diff).map(async ([name, value]) => {
                const before = await RevisionAuditUtil._formatDiffValue(name, value.before),
                    after = await RevisionAuditUtil._formatDiffValue(name, value.after);

                return { name, before, after };
            })
        );

        const ref = fmt`#${revNum}`,
            header = fmt(true)`${titlePrefix} ${bold(ref)} for ${bold(label)}:`;

        const entries = [
            ["Operation", code(revision.operation)],
            ["Actor", actor],
            ["Created", timestamp(revision.created)],
            ["Changed", revision.changed.join(", ")]
        ];

        if (version !== null) {
            entries.splice(2, 0, ["Version", code(version)]);
        }

        if (useSubjectIndex && revision.id !== revNum) {
            entries.splice(-2, 0, ["Global ID", code("#" + revision.id)]);
        }

        const summary = keyValues(entries);
        const description = Util.empty(fields)
            ? fmt(true)`${summary}\n\nNo tracked fields changed.`
            : summary.render(true);

        const embed = new EmbedBuilder().setDescription(description);

        if (!Util.empty(fields)) {
            embed.addFields(
                fields.map(({ name, before, after }) => ({
                    name,
                    value: fmt(true)`Before: ${before}\nAfter: ${after}`
                }))
            );
        }

        if (DiscordUtil.embedComponentsOverSizeLimit(embed)) {
            const changes = fields.map(({ name, before, after }) => fmt`${name}:\n- ${before}\n+ ${after}`),
                detail = Util.empty(changes) ? "No tracked fields changed." : paragraphs(changes);

            const text = fmt(false)`${titlePrefix} #${revNum} for ${label}\n${summary}\n\n${detail}`,
                attach = DiscordUtil.getFileAttach(text, `${filePrefix}-${revNum}.txt`);

            return { content: header, ...attach };
        }

        return { content: header, embeds: [embed] };
    },

    formatRevisionList: async (revisions, getLabel, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const useSubjectIndex = options.perSubject ?? false;

        const formattedRevisions = await Promise.all(
            revisions.map(async revision => {
                const label = getLabel(revision),
                    revNum = useSubjectIndex ? (revision.subjectIndex ?? revision.id) : revision.id;

                const actor = await getClient().formatUser(revision.actor);
                return fmt`#${revNum} ${bold(revision.operation)} ${label} - ${actor} - ${timestamp(revision.created)}\nChanged: ${revision.changed.join(", ")}`;
            })
        );

        return paragraphs(formattedRevisions);
    },

    createListEmbed: async (revisions, page, getLabel, options) => {
        const description = await RevisionAuditUtil.formatRevisionList(revisions, getLabel, options);

        return {
            description: description.render(true),
            footer: { text: `Page ${page} | ${revisions.length} revision${Util.single(revisions) ? "" : "s"}` }
        };
    },

    parseRevisionId: value => {
        value = typeof value === "number" ? value : Util.parseInt(value);
        return Number.isInteger(value) && value > 0 ? value : null;
    },

    clearAudit: async (ctx, manager, isOwner, subjectText) => {
        if (!isOwner) {
            return {
                error: "Only the bot owner can clear audit history."
            };
        }

        const scope = RevisionAuditUtil._parseClearScope(ctx, subjectText);

        if (scope.error) {
            return scope;
        }

        return {
            count: await manager.clearAudit(scope)
        };
    },

    _formatDiffValue: async (field, value) => {
        if (value === null) {
            return "<missing>";
        } else if (typeof value === "undefined") {
            return "<unset>";
        }

        switch (field) {
            case "type":
                return Tag.formatType(value);
            case "owner":
            case "user":
                return await getClient().formatUser(value);
            case "bin":
                return fmt`[binary data: ${Util.getByteLength(value)} bytes]`;
            default:
                return typeof value === "string" ? value : JSON.stringify(value);
        }
    },

    _parseClearScope: (ctx, subjectText) => {
        const scopeArgs = String(ctx.arg("scopeArgs") ?? "").trim(),
            tokens = Util.empty(scopeArgs) ? [] : scopeArgs.split(/\s+/),
            dates = DateUtil.parseRange(ctx.arg("from"), ctx.arg("to"));

        let subject = null,
            fromId = null,
            toId = null;

        if (!Util.empty(subjectText)) {
            subject = subjectText;
        }

        if (subject === null && !Util.empty(tokens) && RevisionAuditUtil.parseRevisionId(Util.first(tokens)) === null) {
            subject = tokens.shift();
        }

        if (!Util.empty(tokens)) {
            fromId = RevisionAuditUtil.parseRevisionId(tokens.shift());
            toId = fromId;

            if (fromId === null) {
                return {
                    error: `Invalid revision ID: \`${scopeArgs}\`.`
                };
            }

            if (!Util.empty(tokens)) {
                toId = RevisionAuditUtil.parseRevisionId(tokens.shift());

                if (toId === null) {
                    return {
                        error: `Invalid revision range: \`${scopeArgs}\`.`
                    };
                }
            }

            if (!Util.empty(tokens)) {
                return {
                    error: `Invalid revision range: \`${scopeArgs}\`.`
                };
            }
        }

        if (fromId !== null && toId !== null && fromId > toId) {
            [fromId, toId] = [toId, fromId];
        }

        if ((fromId !== null || toId !== null) && (dates.from !== null || dates.to !== null)) {
            return {
                error: "Revision IDs and date filters can't be combined."
            };
        }

        return {
            subject,
            fromId,
            toId,
            from: dates.from,
            to: dates.to
        };
    }
});

export default RevisionAuditUtil;
