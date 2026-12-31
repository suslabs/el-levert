import { Events } from "discord.js";
import { expect, test, vi } from "vitest";

import { createDiscordUser } from "../helpers/discordStubs.js";
import { cleanupRuntime, createRuntime } from "../helpers/runtimeHarness.js";

test("registered Discord listeners observe real authors and current identities through reload", async () => {
    const runtime = await createRuntime({ loadHandlers: true, loadEvents: true, loadVMs: false });
    const { client } = runtime;
    const gateway = client.client;
    const user = createDiscordUser({ id: "100000000000000025" });
    const bot = createDiscordUser({ id: "100000000000000026", bot: true });

    try {
        const ready = vi.spyOn(client, "onReady").mockImplementation(() => {});
        const create = vi.spyOn(client.messageDispatcher, "processCreate").mockResolvedValue(null);
        vi.spyOn(client.messageDispatcher, "processEdit").mockResolvedValue(null);
        vi.spyOn(client.interactionDispatcher, "processCreate").mockResolvedValue(null);
        gateway.users.cache.set(bot.id, bot);
        gateway.emit(Events.ClientReady, gateway);
        expect(ready).toHaveBeenCalledOnce();
        gateway.emit(Events.MessageCreate, { author: user, webhookId: null });
        gateway.emit(Events.MessageCreate, { author: { ...user, id: "webhook" }, webhookId: "webhook" });
        gateway.emit(Events.MessageUpdate, {}, { author: { ...user, id: "partial" }, partial: true, webhookId: null });
        gateway.emit(Events.MessageUpdate, {}, { author: { ...user, id: "edited" }, partial: false, webhookId: null });
        gateway.emit(Events.InteractionCreate, { user: { ...user, id: "clicker" } });
        gateway.emit(Events.GuildMemberAdd, { user });
        gateway.emit(Events.GuildMemberUpdate, { user }, { user: { ...user, username: "renamed" } });
        gateway.emit(Events.GuildMemberRemove, { user: { ...user, username: "renamed" } });
        gateway.emit(Events.UserUpdate, user, { ...user, username: "current" });
        expect(create).toHaveBeenCalledTimes(2);
        await client.userManager.flush();
        const records = await client.userManager.user_db.fetchMany([
            user.id,
            bot.id,
            "webhook",
            "partial",
            "edited",
            "clicker"
        ]);
        expect(records.map(record => record.id).sort()).toEqual([user.id, bot.id, "clicker", "edited"]);
        expect(records.find(record => record.id === user.id).username).toBe("current");
        client._unloadEvents();
        expect(gateway.listenerCount(Events.UserUpdate)).toBe(0);
        await client._loadEvents();
        expect(gateway.listenerCount(Events.UserUpdate)).toBe(1);
    } finally {
        await cleanupRuntime(runtime);
    }
});
