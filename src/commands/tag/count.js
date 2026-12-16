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

        const u_name = ctx.arg("subject");

        findUser: if (!Util.empty(u_name)) {
            all = u_name === "all";
            newTags = u_name === "new";
            scriptTags = u_name === "script";
            own = u_name === "me";

            if (all || newTags || scriptTags) {
                break findUser;
            } else if (own) {
                user = ctx.author;
            } else {
                const find = Util.first(await getClient().findUsers(u_name, { sv_id: ctx.guildId }));

                if (typeof find === "undefined") {
                    return fmt`${configEmoji("warn")} User ${code(u_name)} not found.`;
                }

                user = find.user;
            }
        }

        const flags = [newTags ? "new" : null, scriptTags ? "script" : null],
            count = await getClient().tagManager.count(user?.id, flags);

        const registered = count > 0 ? number(count) : "no";

        if (own) {
            return fmt`${configEmoji("info")} You have ${bold(registered)} tag${Util.s(count)}.`;
        } else if (typeof user !== "undefined") {
            return fmt`${configEmoji("info")} User ${code(user.username)} has ${bold(registered)} tag${Util.s(count)}.`;
        } else {
            const are = Util.s(count, "are", "is"),
                flagName = Util.first(flags.filter(name => name !== null)),
                areType = flagName ? flagName + " " : "";

            return fmt`${configEmoji("info")} There ${are} ${bold(registered)} ${areType}tag${Util.s(count)} registered.`;
        }
    }
}

export default TagCountCommand;
