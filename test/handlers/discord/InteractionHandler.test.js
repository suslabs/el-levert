import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import InteractionModes from "../../../src/structures/interaction/InteractionModes.js";

import Util from "../../../src/util/Util.js";

import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction, createDiscordUser } from "../../helpers/discordStubs.js";

let runtime, handler, ctx;
let PageView;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ({ default: PageView } = await import("../../../src/structures/views/PageView.js"));
    handler = runtime.client.interactionHandler;

    const command = getCommand(runtime, "tag").getSubcmd("list");
    ctx = createDiscordCommandContext(command, "", { handler: runtime.client.commandHandler });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
});

function createPager(timeout) {
    return new PageView({
        items: ["one", "two"],
        limit: 1,
        render: items => Util.first(items),
        interactionMode: InteractionModes.authorOnly,
        timeout
    });
}

describe("InteractionHandler", () => {
    test("unloads interaction tracking synchronously without changing message reply tracking", async () => {
        const view = createPager(0);
        await view.send(ctx);
        await handler.tracker.sweepItems(Date.now() + Util.durationMillis.day);
        expect(handler.getSession(view.session.id)).toBe(view.session);

        expect(handler.unload()).toBeUndefined();
        expect(handler.getSession(view.session.id)).toBeNull();
        expect(runtime.client.commandHandler.getReply(ctx.msg)).toBe(view.session.message);
    });

    test("ignores other interaction types and warns privately about expired sessions", async () => {
        const other = { isMessageComponent: () => false, isModalSubmit: () => false };
        await expect(handler.execute(other)).resolves.toBe(false);

        const expired = createDiscordInteraction("page:next:expired123");
        await expect(handler.execute(expired)).resolves.toBe(false);
        expect(expired.calls).toEqual([
            ["reply", expect.objectContaining({ content: expect.stringContaining("expired"), ephemeral: true })]
        ]);
    });

    test("dispatches a jump modal and binds its actual edited message", async () => {
        const paginator = createPager(0);
        const msg = await paginator.send(ctx);
        const jump = createDiscordInteraction(paginator.buildCustomId("jump"), { user: ctx.author, message: msg });

        await expect(handler.execute(jump)).resolves.toBe(true);
        const [kind, modal] = Util.first(jump.calls);
        expect(kind).toBe("showModal");

        const id = modal.toJSON().custom_id;
        expect(ComponentSession.parseCustomId(id).action).toBe("modal");
        const submit = createDiscordInteraction(id, {
            user: ctx.author,
            message: msg,
            fields: { getTextInputValue: () => "2" }
        });

        await expect(handler.execute(submit)).resolves.toBe(true);
        expect(paginator.paginator.page).toBe(2);
        expect(paginator.session.message).toBe(await submit.fetchReply());
        expect(paginator.session.message.content).toBe("two");
        expect(handler.getSession(paginator.session.id)).toBe(paginator.session);
    });

    test("renews an idle deadline only for valid authorized activity", async () => {
        const start = Date.now();
        let now = start;
        vi.spyOn(Date, "now").mockImplementation(() => now);

        const paginator = createPager(100);
        const sent = await paginator.send(ctx);
        const { session } = paginator;
        const next = paginator.buildCustomId("next");

        now = start + 60;
        const ownerClick = createDiscordInteraction(next, { user: ctx.author, message: sent });
        await expect(handler.execute(ownerClick)).resolves.toBe(true);

        now = start + 120;
        expect(handler.getSession(session.id)).toBe(session);
        const visitor = createDiscordInteraction(next, { user: createDiscordUser({ id: "visitor" }), message: sent });
        await expect(handler.execute(visitor)).resolves.toBe(true);

        const unknown = createDiscordInteraction(paginator.buildCustomId("unknown"), {
            user: ctx.author,
            message: sent
        });
        await expect(handler.execute(unknown)).resolves.toBe(false);

        now = start + 170;
        await handler.tracker.sweepItems();
        expect(handler.getSession(session.id)).toBeNull();
        expect(session.active).toBe(false);
    });
});
