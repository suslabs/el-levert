import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.MessageUpdate,

    listener: (oldMsg, newMsg) => {
        if (!newMsg.partial && newMsg.webhookId === null) {
            getClient().userManager.observe(newMsg.author);
        }

        return getClient().messageDispatcher.processEdit(oldMsg, newMsg);
    }
};
