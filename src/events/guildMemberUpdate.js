import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.GuildMemberUpdate,

    listener: (oldMember, member) => {
        getClient().userManager.observe(member.user);
    }
};
