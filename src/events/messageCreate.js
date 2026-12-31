import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.MessageCreate,

    listener: msg => {
        if (msg.webhookId === null) {
            getClient().userManager.observe(msg.author);
        }

        return getClient().messageDispatcher.processCreate(msg);
    }
};
