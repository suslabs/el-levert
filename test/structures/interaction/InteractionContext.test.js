import { expect, test, vi } from "vitest";

import DiscordReplySender from "../../../src/client/reply/DiscordReplySender.js";
import CommandContext from "../../../src/structures/command/context/CommandContext.js";
import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import InteractionContext from "../../../src/structures/interaction/InteractionContext.js";
import InteractionModes from "../../../src/structures/interaction/InteractionModes.js";

import { createDiscordInteraction, createDiscordUser, defaultReplyValue } from "../../helpers/discordStubs.js";

test("keeps the actor and clicked message live while access follows the session policy", async () => {
    const ownerId = "owner";
    const message = await defaultReplyValue("Pick a page");
    const user = createDiscordUser({ id: "actor" });
    const session = new ComponentSession(new CommandContext({ author: createDiscordUser({ id: ownerId }) }), {
        interactionMode: InteractionModes.ephemeralOthers,
        timeout: 0
    });
    const interaction = createDiscordInteraction("page:next:session", { user, message });
    const ctx = new InteractionContext({ interaction, session });

    expect(ctx.user).toBe(user);
    expect(ctx.message).toBe(message);
    expect(ctx.isViewOwner).toBe(false);
    expect(ctx.canUpdateView).toBe(false);

    session.interactionMode = InteractionModes.anyone;
    expect(ctx.canUpdateView).toBe(true);

    await ctx.deferUpdate();
    expect(ctx.deferredUpdate).toBe(true);
    expect(interaction.calls).toEqual([["deferUpdate"]]);
});

test("delivers the live interaction and keeps options intact", async () => {
    const delivery = new DiscordReplySender(),
        replySpy = vi.spyOn(delivery, "replyToInteraction").mockResolvedValue(undefined),
        updateSpy = vi.spyOn(delivery, "updateInteraction").mockResolvedValue(undefined);
    const interaction = createDiscordInteraction("page:next:session");
    const ctx = new InteractionContext({ interaction, delivery });

    await ctx.reply("private", { ephemeral: true });
    await ctx.update("updated", { fetchMessage: true });

    expect(replySpy).toHaveBeenCalledWith(interaction, "private", { ephemeral: true });
    expect(updateSpy).toHaveBeenCalledWith(interaction, "updated", { fetchMessage: true });
});
