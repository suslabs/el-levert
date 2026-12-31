import { getClient } from "../../../LevertClient.js";

import ObjectUtil from "../../../util/ObjectUtil.js";
import DiscordUtil from "../../../util/DiscordUtil.js";
import VMUtil from "../../../util/vm/VMUtil.js";

const FakeUtil = Object.freeze({
    reply: (reply, text, options) => {
        const format = VMUtil.formatReply(text, options);

        if (typeof format.file !== "undefined") {
            Object.assign(format, DiscordUtil.getFileAttach(format.file.data, format.file.name));
        }

        reply.reply = format;
    },

    findUsers: async query => {
        const manager = getClient().userManager;

        const id = typeof query === "string" ? DiscordUtil.parseUserToken(query.trim()) : null;

        let matches;

        if (id === null) {
            ({ matches } = await manager.search(query, { onlyMembers: true }));
        } else {
            const record = await manager.getUser(id, { live: true });
            matches = record === null ? [] : [record];
        }

        return matches.map(record => {
            const { id, username, globalName, bot, nickname, member } = record,
                user = { id, username, globalName, bot };

            return {
                ...user,
                user,
                nickname,
                displayName: nickname ?? globalName ?? username,
                guildId: member?.guild.id,
                joinedTimestamp: member?.joinedTimestamp,
                roles: member?._roles
            };
        });
    },

    dumpTags: () => {
        return getClient().tagManager.dump();
    },

    fetchTag: async (name, options) => {
        options = ObjectUtil.guaranteeObject(options, "aliasOriginal");

        const aliasOriginal = options.aliasOriginal ?? false;

        let tag = await getClient().tagManager.fetch(name);

        if (tag === null) {
            return null;
        }

        if (tag.isAlias) {
            tag = await getClient().tagManager.fetchAlias(tag, aliasOriginal);
        }

        return tag;
    }
});

export default FakeUtil;
