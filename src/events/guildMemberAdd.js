import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.GuildMemberAdd,

    listener: member => {
        getClient().userManager.observe(member.user);
    }
};
