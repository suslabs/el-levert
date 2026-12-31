import { Events } from "discord.js";

import { getClient } from "../LevertClient.js";

export default {
    name: Events.InteractionCreate,

    listener: interaction => {
        getClient().userManager.observe(interaction.user);
        return getClient().interactionDispatcher.processCreate(interaction);
    }
};
