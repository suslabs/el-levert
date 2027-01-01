import Tag from "../../structures/tag/Tag.js";
import ReplyView from "../../structures/views/ReplyView.js";
import ContentComponent from "../../structures/components/ContentComponent.js";
import AttachmentComponent from "../../structures/components/AttachmentComponent.js";

import RevisionActors from "../../structures/revision/RevisionActors.js";

import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, keyValues, paragraphs, timestamp } from "../../structures/text/format.js";

import Util from "../Util.js";
import DiscordUtil from "../DiscordUtil.js";
import ObjectUtil from "../ObjectUtil.js";
import DateUtil from "../date/DateUtil.js";

const revisionIdRegex = /^\d+$/,
    revisionRangeRegex = /^(\d+)-(\d+)$/;

const RevisionAuditUtil = Object.freeze({
    createDetailResponse: async (detail, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const filePrefix = options.filePrefix ?? "revision",
            titlePrefix = options.titlePrefix ?? "Revision",
            label = options.label ?? detail.label ?? "";

        const useSubjectIndex = options.perSubject ?? false;

        const { revision, diff } = detail,
            revNum = useSubjectIndex ? (revision.subjectIndex ?? revision.id) : revision.id;

        const ids = new Set();

        if (!RevisionActors.has(revision.actor)) {
            ids.add(revision.actor);
        }

        for (const field of ["owner", "user"]) {
            if (Object.hasOwn(diff, field)) {
                const { before, after } = diff[field];
                ids.add(before);
                ids.add(after);
            }
        }

        const users = await getClient().userManager.getUsers(ids),
            actor = RevisionAuditUtil._formatActor(revision.actor, users) ?? code(RevisionActors.none);

        let version = options.version ?? null;

        if (version === null) {
            const typeBuf = detail.after?.type ?? detail.before?.type ?? null;

            if (typeBuf !== null) {
                try {
                    version = new Tag({ type: typeBuf }).getVersion();
                } catch (err) {}
            }
        }

        const fields = Object.entries(diff).map(([name, value]) => {
            const before = RevisionAuditUtil._formatDiffValue(name, value.before, users),
                after = RevisionAuditUtil._formatDiffValue(name, value.after, users);

            return { name, before, after };
        });

        const header = fmt`${configEmoji("info")} ${titlePrefix} ${bold("#" + revNum)} for ${bold(label)}:`;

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

        if (options.extraEntries != null) {
            entries.push(...options.extraEntries);
        }

        const summary = keyValues(entries),
            description = Util.empty(fields) ? fmt`${summary}\n\nNo tracked fields changed.` : summary;

        const embed = { description };

        if (!Util.empty(fields)) {
            embed.fields = fields.map(({ name, before, after }) => ({
                name,
                value: fmt`Before: ${before}\nAfter: ${after}`
            }));
        }

        const reply = ReplyView.withEmbed(header, embed),
            { view, oversized } = getClient().replyDelivery.renderer.inspectEmbeds(reply, false);

        if (oversized) {
            const changes = fields.map(({ name, before, after }) => fmt`${name}:\n- ${before}\n+ ${after}`),
                detail = Util.empty(changes) ? "No tracked fields changed." : paragraphs(changes);

            const text = fmt(false)`${titlePrefix} #${revNum} for ${label}\n${summary}\n\n${detail}`,
                attach = DiscordUtil.getFileAttach(text, `${filePrefix}-${revNum}.txt`);

            return { content: header, ...attach };
        }

        return view;
    },

    formatRevisionList: async (revisions, getLabel, options) => {
        options = ObjectUtil.guaranteeObject(options);

        const useSubjectIndex = options.perSubject ?? false;

        const ids = new Set(revisions.map(revision => revision.actor).filter(actor => !RevisionActors.has(actor))),
            users = await getClient().userManager.getUsers(ids);

        const formattedRevisions = revisions.map(revision => {
            const label = getLabel(revision),
                revNum = useSubjectIndex ? (revision.subjectIndex ?? revision.id) : revision.id;

            const actor = RevisionAuditUtil._formatActor(revision.actor, users);

            if (actor === null) {
                return fmt`#${revNum} ${bold(revision.operation)} ${label} - ${timestamp(revision.created)}\nChanged: ${revision.changed.join(", ")}`;
            }

            return fmt`#${revNum} ${bold(revision.operation)} ${label} - ${actor} - ${timestamp(revision.created)}\nChanged: ${revision.changed.join(", ")}`;
        });

        return paragraphs(formattedRevisions);
    },

    createListEmbed: async (revisions, page, getLabel, options) => {
        const description = await RevisionAuditUtil.formatRevisionList(revisions, getLabel, options);

        return {
            description,
            footer: { text: `Page ${page} | ${revisions.length} revision${Util.s(revisions)}` }
        };
    },

    createRevertConfirmReply: (header, lines, filename) => {
        const description = paragraphs(lines),
            reply = ReplyView.withEmbed(header, { description });

        const { view, oversized } = getClient().replyDelivery.renderer.inspectEmbeds(reply, false);

        if (oversized) {
            return new ReplyView([new ContentComponent(header), AttachmentComponent.fromText(description, filename)]);
        }

        return view;
    },

    parseRevisionId: value => {
        if (typeof value === "string") {
            value = value.trim();

            if (!revisionIdRegex.test(value)) {
                return null;
            }

            value = Number(value);
        }

        return Number.isSafeInteger(value) && value > 0 ? value : null;
    },

    parseRevisionSelector: value => {
        if (typeof value === "number") {
            const id = RevisionAuditUtil.parseRevisionId(value);
            return id === null ? null : { type: "id", id };
        }

        if (typeof value !== "string") {
            return null;
        }

        value = value.trim();

        if (revisionIdRegex.test(value)) {
            const id = RevisionAuditUtil.parseRevisionId(value);
            return id === null ? null : { type: "id", id };
        }

        const match = value.match(revisionRangeRegex);

        if (match === null) {
            return null;
        }

        let from = RevisionAuditUtil.parseRevisionId(match[1]),
            to = RevisionAuditUtil.parseRevisionId(match[2]);

        if (from === null || to === null) {
            return null;
        }

        if (from > to) {
            [from, to] = [to, from];
        }

        return { type: "range", from, to };
    },

    parseRevisionSelection: tokens => {
        if (!Array.isArray(tokens) || Util.empty(tokens)) {
            return null;
        }

        const idSet = new Set(),
            ranges = [];

        for (const token of tokens) {
            const parsed = RevisionAuditUtil.parseRevisionSelector(token);

            if (parsed === null) {
                return null;
            } else if (parsed.type === "id") {
                idSet.add(parsed.id);
            } else {
                ranges.push({ from: parsed.from, to: parsed.to });
            }
        }

        const ids = Array.from(idSet).sort((a, b) => a - b),
            isMultiple = tokens.length > 1 || !Util.empty(ranges);

        return { ids, ranges, isMultiple };
    },

    parseDates: ctx => {
        const from = ctx.arg("from")?.trim(),
            to = ctx.arg("to")?.trim();

        if ([from, to].some(date => typeof date !== "undefined" && Util.empty(date))) {
            return { error: "Supply a date for each date filter." };
        }

        try {
            return DateUtil.parseRange(from, to, { complete: true, now: Date.now() });
        } catch (err) {
            if (err.name !== "UtilError") {
                throw err;
            }

            return { error: err.message };
        }
    },

    parseClearScope: ctx => {
        if (!getClient().permManager.isOwner(ctx.author.id)) {
            return { error: "Only the bot owner can clear audit history." };
        }

        if (Util.empty(ctx.argsText)) {
            return { subject: null };
        }

        if (!ctx.parseArgs().valid) {
            return { error: "Invalid audit scope." };
        }

        const dates = RevisionAuditUtil.parseDates(ctx);

        if (dates.error) {
            return dates;
        }

        const tokens = ctx.arg("scopeArgs"),
            hasDates = dates.from !== null || dates.to !== null;

        if (Util.empty(tokens)) {
            return hasDates ? { subject: null, ...dates } : { error: "Supply an audit filter." };
        }

        if (tokens.some(token => Util.empty(token.trim()))) {
            return { error: "Audit arguments cannot be empty." };
        }

        const [first, ...rest] = tokens,
            firstId = RevisionAuditUtil.parseRevisionId(first),
            subject = firstId === null ? first : null;

        const ids = subject === null ? tokens : rest;

        if (Util.empty(ids)) {
            return { subject, ...dates };
        }

        if (hasDates) {
            return { error: "Revision IDs and date filters can't be combined." };
        }

        if (ids.length > 2) {
            return { error: "Supply at most two revision IDs." };
        }

        let fromId = firstId ?? RevisionAuditUtil.parseRevisionId(ids[0]),
            toId = Util.single(ids) ? fromId : RevisionAuditUtil.parseRevisionId(ids[1]);

        if (fromId === null || toId === null) {
            return { error: "Invalid revision range." };
        }

        if (fromId > toId) {
            [fromId, toId] = [toId, fromId];
        }

        return { subject, fromId, toId };
    },

    _formatActor: (actor, users) => {
        if (actor === RevisionActors.none) {
            return null;
        } else if (actor === RevisionActors.unknown) {
            return code(RevisionActors.unknown);
        } else {
            return DiscordUtil.formatUser(users.get(actor) ?? actor);
        }
    },

    _formatDiffValue: (field, value, users) => {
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
                return DiscordUtil.formatUser(users.get(value) ?? value);
            case "bin":
                return fmt`[binary data: ${Util.getByteLength(value)} bytes]`;
            default:
                return typeof value === "string" ? value : JSON.stringify(value);
        }
    }
});

export default RevisionAuditUtil;
