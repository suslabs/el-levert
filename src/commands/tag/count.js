import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";

class TagCountCommand {
    static info = {
        name: "count",
        parent: "tag",
        subcommand: true,
        args: "[scope]",
        description:
            "Counts registered tags. Can count total tags, new-format tags, script tags, or tags owned by you or a specific user.",
        usage: "- [scope]: Filter count by 'all', 'new', 'scripts', or a target username/mention.",
        arguments: [
            {
                name: "subject",
                kind: "positional",
                index: 0,
                lowercase: true
            }
        ]
    };

    async handler(ctx) {
        let user;

        let all = false,
            newTags = false,
            scriptTags = false,
            own = false;

        findUser: if (!Util.empty(ctx.argsText)) {
            const u_name = ctx.arg("subject");

            all = u_name === "all";
            newTags = u_name === "new";
            scriptTags = u_name === "script";
            own = u_name === "me";

            if (all || newTags || scriptTags) {
                break findUser;
            } else if (own) {
                user = ctx.msg.author;
            } else {
                const find = Util.first(await getClient().findUsers(u_name, { sv_id: ctx.guildId }));

                if (typeof find === "undefined") {
                    return fmt(true)`${configEmoji("warn")} User ${code(u_name)} not found.`;
                }

                user = find.user;
            }
        }

        const flags = [newTags ? "new" : null, scriptTags ? "script" : null],
            count = await getClient().tagManager.count(user?.id, flags);

        const s = count === 1 ? "" : "s",
            registered = count > 0 ? number(count) : "no";

        if (own) {
            return fmt(true)`${configEmoji("info")} You have ${bold(registered)} tag${s}.`;
        } else if (typeof user !== "undefined") {
            return fmt(true)`${configEmoji("info")} User ${code(user.username)} has ${bold(registered)} tag${s}.`;
        } else {
            const are = count === 1 ? "is" : "are",
                flagName = Util.first(flags.filter(name => name !== null)),
                areType = flagName ? flagName + " " : "";

            return fmt(true)`${configEmoji("info")} There ${are} ${bold(registered)} ${areType}tag${s} registered.`;
        }
    }
}

export default TagCountCommand;
