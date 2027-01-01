import PageView from "./PageView.js";
import ReplyView from "./ReplyView.js";
import RevisionManager from "../../managers/database/revision/RevisionManager.js";

import RevisionActors from "../revision/RevisionActors.js";

import { fmt, bold, configEmoji } from "../text/format.js";

import ObjectUtil from "../../util/ObjectUtil.js";
import RevisionUtil from "../../util/RevisionUtil.js";
import RevisionAuditUtil from "../../util/commands/RevisionAuditUtil.js";

class RevisionAuditView extends PageView {
    static defaultGlobalHidden = Object.freeze([RevisionManager.baselineOperation]);

    constructor(spec) {
        spec = ObjectUtil.guaranteeObject(spec);

        const filters = ObjectUtil.guaranteeObject(spec.filters),
            perSubject = spec.perSubject ?? false;

        const title = spec.title ?? "Audit",
            scope = spec.scope ?? "",
            getLabel = spec.getLabel,
            fetchRevisions = spec.fetch;

        let hidden;

        if (Object.hasOwn(spec, "hidden") && typeof spec.hidden !== "undefined") {
            hidden = RevisionUtil.normalizeHidden(spec.hidden);
        } else if (!perSubject && filters.operation == null && filters.actor !== RevisionActors.none) {
            hidden = [...RevisionAuditView.defaultGlobalHidden];
        } else {
            hidden = null;
        }

        const queryFilters = hidden === null ? filters : { ...filters, hidden };

        super({
            ...spec,
            fetch: page => fetchRevisions(queryFilters, page),
            render: async (items, { page }) => {
                const header = fmt`${configEmoji("info")} ${title} page ${bold(page)}${scope}:`;

                const embed = await RevisionAuditUtil.createListEmbed(items, getLabel, { perSubject });
                return ReplyView.withEmbed(header, embed);
            },
            dumpHeader: spec.dumpHeader ?? fmt`${configEmoji("info")} ${title}${scope}:`,
            formatDump: items => RevisionAuditUtil.formatRevisionList(items, getLabel, { perSubject })
        });

        this.filters = filters;
        this.perSubject = perSubject;
        this.hidden = hidden;

        this._auditSpec = spec;
    }

    _cloneView(options) {
        return new RevisionAuditView({
            ...this._auditSpec,
            initialData: null,
            page: options.page,
            limit: this.paginator.pageSize,
            window: this.paginator.window
        });
    }
}

export default RevisionAuditView;
