import AttachmentComponent from "../../structures/components/AttachmentComponent.js";
import ContentComponent from "../../structures/components/ContentComponent.js";
import ReplyView from "../../structures/views/ReplyView.js";

import { getClient } from "../../LevertClient.js";

import { fmt, configEmoji, shortDuration, table } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

function formatDetail(row) {
    const parts = [];

    if (row.rejectedStatus !== null) {
        parts.push(`HTTP ${row.rejectedStatus}`);
    } else {
        if (row.status !== null) {
            parts.push(`HTTP ${row.status}`);
        }

        if (row.hits > 0) {
            parts.push(`${row.hits} hit${Util.s(row.hits)}`);
        }

        if (row.remainingMs > 0) {
            parts.push(shortDuration(row.remainingMs).render(false));
        }

        if (row.stream && row.state === "cooldown") {
            parts.push("stream");
        }
    }

    if (row.thinkingDisabled) {
        parts.push("no thinking");
    }

    return Util.empty(parts) ? "-" : parts.join(", ");
}

function summarize(rows) {
    const counts = { ready: 0, cooldown: 0, probing: 0, rejected: 0 };

    for (const row of rows) {
        counts[row.state]++;
    }

    return fmt`${configEmoji("info")} AI models: ${counts.ready} ready, ${counts.cooldown} cooling down, ${counts.probing} probing, ${counts.rejected} rejected.`;
}

class AskStatusCommand {
    static info = {
        name: "status",
        parent: "ask",
        subcommand: true,
        allowed: "mod",
        category: "ai",
        description: "Show configured AI models, key states, active cooldown scopes, and remaining cooldown time."
    };

    handler() {
        if (getClient().checkComponent("managers", "aiManager", { throwErrors: false, altName: "AI" })) {
            return fmt`${configEmoji("error")} AI is currently unavailable.`;
        }

        const statusRows = getClient().aiManager.router.getStatus(),
            header = summarize(statusRows);

        if (Util.empty(statusRows)) {
            return fmt`${header} No models configured.`;
        }

        const rows = statusRows.map(row => [
            row.model,
            String(row.key),
            row.state,
            row.scope ?? "-",
            formatDetail(row)
        ]);

        const layout = table(rows, {
            header: [["Model", "Key", "State", "Scope", "Detail"]],
            style: "square",
            horizontalRules: "none",
            verticalRules: "inner",
            sectionRules: true,
            language: "txt"
        });

        const reply = ReplyView.withEmbed(header, { description: layout }),
            inspected = getClient().replyDelivery.renderer.inspectEmbeds(reply);

        if (!inspected.oversized) {
            return inspected.view;
        }

        return new ReplyView([
            new ContentComponent(header),
            AttachmentComponent.fromText(layout.render(false), "ai-status.txt")
        ]);
    }
}

export default AskStatusCommand;
