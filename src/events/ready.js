import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.ClientReady,
    once: true,

    listener: client => {
        const manager = getClient().userManager;

        for (const user of client.users.cache.values()) {
            manager.observe(user);
        }

        for (const guild of client.guilds.cache.values()) {
            for (const member of guild.members.cache.values()) {
                manager.observe(member.user);
            }
        }

        getClient().onReady();
    }
};
