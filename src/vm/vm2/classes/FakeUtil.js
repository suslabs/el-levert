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

    findUsers: (name, options) => {
        return getClient().findUsers(name, options);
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
