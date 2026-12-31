import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.GuildMemberRemove,

    listener: member => {
        getClient().userManager.observe(member.user);
    }
};
