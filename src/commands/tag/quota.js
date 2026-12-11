import { getClient } from "../../LevertClient.js";

import { fmt, bold, configEmoji } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class TagQuotaCommand {
    static info = {
        name: "quota",
        parent: "tag",
        subcommand: true,
        description:
            "Displays your current tag storage consumption in kilobytes and tag count, along with the allowed limits."
    };

    async handler(ctx) {
        const { quota, count } = await getClient().tagManager.getQuota(ctx.msg.author.id);

        if (count <= 0) {
            return fmt(true)`${configEmoji("info")} You have ${bold("no")} tags.`;
        }

        const maxQuota = getClient().tagManager.maxQuota,
            maxTagCount = getClient().tagManager.maxTagCount;

        const roundedOwnQuota = Util.smallRound(quota, 2),
            tagsLabel = count === 1 ? "tag" : "tags";

        const tagCount = maxTagCount === -1 || typeof maxTagCount !== "number" ? count : count + "/" + maxTagCount;

        const countStr = fmt`${bold(tagCount)} ${tagsLabel}`;

        if (quota <= 0) {
            return fmt(
                true
            )`${configEmoji("info")} You have ${countStr}, but aren't using any of the available storage.`;
        } else if (maxQuota === -1) {
            const used = fmt`${roundedOwnQuota} kb`;
            return fmt(
                true
            )`${configEmoji("info")} You're using ${bold(used)} of the available storage across ${countStr}. (unlimited)`;
        }

        const perc = Util.round((quota / maxQuota) * 100, 2),
            roundedMaxQuota = Util.smallRound(maxQuota, 2);

        const used = fmt`${roundedOwnQuota}/${roundedMaxQuota} kb`;
        return fmt(
            true
        )`${configEmoji("info")} You're using ${bold(used)} of the available storage across ${countStr}. (${bold(perc + "%")})`;
    }
}

export default TagQuotaCommand;
