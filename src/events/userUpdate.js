import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.UserUpdate,

    listener: (oldUser, user) => {
        getClient().userManager.observe(user);
    }
};
