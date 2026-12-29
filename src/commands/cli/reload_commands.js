import { getClient } from "../../LevertClient.js";

class ReloadCommandsCommand {
    static info = {
        name: "reload_commands"
    };

    async handler() {
        getClient().silenceDiscordTransports(true);

        try {
            await getClient().commandManager.reloadCommands();
        } finally {
            getClient().silenceDiscordTransports(false);
        }

        return "Reloaded commands!";
    }
}

export default ReloadCommandsCommand;
