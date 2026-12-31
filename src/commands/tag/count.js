import { getClient } from "../../LevertClient.js";

import { fmt, bold, code, configEmoji, number } from "../../structures/text/format.js";

import Util from "../../util/Util.js";
import UserCommandUtil from "../../util/commands/UserCommandUtil.js";

class TagCountCommand {
    static info = {
        name: "count",
        parent: "tag",
        subcommand: true,
        args: "[scope]",
        description:
            "Counts registered tags. Can count total tags, new-format tags, script tags, or tags owned by you or a specific user.",
        usage: "Omit for all tags or supply all, new, script, me, self, a name, mention or ID. Quote names with spaces.",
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
        const u_name = ctx.arg("subject");

        let user = null;

        let flag = null;

        if (typeof u_name !== "undefined") {
            switch (u_name) {
                case "all":
                    break;
                case "new":
                case "script":
                    flag = u_name;
                    break;
                default: {
                    const { target, error } = await UserCommandUtil.resolve(ctx, u_name);

                    if (error) {
                        return fmt`${configEmoji("warn")} ${error}`;
                    }

                    user = target;

                    break;
                }
            }
        }

        const flags = flag === null ? [] : [flag],
            count = await getClient().tagManager.count(user?.id, flags);

        const registered = count > 0 ? number(count) : "no";

        if (user?.isSelf) {
            return fmt`${configEmoji("info")} You have ${bold(registered)} tag${Util.s(count)}.`;
        } else if (user !== null) {
            return fmt`${configEmoji("info")} User ${code(user.username)} has ${bold(registered)} tag${Util.s(count)}.`;
        } else {
            const are = Util.s(count, "are", "is"),
                areType = flag === null ? "" : `${flag} `;

            return fmt`${configEmoji("info")} There ${are} ${bold(registered)} ${areType}tag${Util.s(count)} registered.`;
        }
    }
}

export default TagCountCommand;
