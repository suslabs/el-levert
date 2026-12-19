import { vi } from "vitest";

import Util from "../../src/util/Util.js";

import { createCommandMessage, executeCommand, getCommand } from "./commandHarness.js";
import { createDiscordInteraction } from "./discordStubs.js";

function createReminderContext(runtime, overrides) {
    const command = getCommand(runtime, "r"),
        msg = createCommandMessage(command.prefix + "r", overrides);

    const handler = runtime.client.commandHandler,
        reply = vi.spyOn(msg, "reply");

    async function send(text) {
        reply.mockClear();
        const result = await executeCommand(command, text, { msg, handler });

        if (Util.empty(reply.mock.results)) {
            return runtime.client.replyDelivery.renderer.render(result);
        }

        return await Util.last(reply.mock.results).value;
    }

    function click(message, id, options = {}) {
        const interaction = createDiscordInteraction(id, { user: msg.author, message, ...options });

        return Object.assign(interaction, {
            client: runtime.client.client,
            id: "100000000000000031",
            channelId: msg.channel.id,
            channel: msg.channel,
            guildId: msg.guildId,
            guild: msg.guild,
            member: msg.member
        });
    }

    return { msg, command, user: msg.author.id, send, click, reply };
}

function getButton(message, action) {
    const buttons = message.components.flatMap(row => row.components);
    return buttons.find(button => button.data.custom_id.includes(`:${action}:`)).data.custom_id;
}

export { createReminderContext, getButton };
