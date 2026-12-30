import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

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
let ComponentSession, InteractiveView, PageView;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    ComponentSession = (await import("../../../src/structures/interaction/ComponentSession.js")).default;
    InteractiveView = (await import("../../../src/structures/views/InteractiveView.js")).default;
    PageView = (await import("../../../src/structures/views/PageView.js")).default;
    handler = runtime.client.interactionHandler;

    const command = getCommand(runtime, "tag").getSubcmd("list");
    ctx = createDiscordCommandContext(command, "", { handler: runtime.client.commandHandler });
});

function createActionView(action) {
    class ActionView extends InteractiveView {
        static customIdPrefix = "test";

        handleInteraction(actionCtx) {
            return action(actionCtx);
        }
    }

    return new ActionView();
}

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

function createCommandClick(action, user, message) {
    const view = createActionView(action);
    const session = new ComponentSession(ctx, { view, message, interactionMode: InteractionModes.anyone });
    handler.registerSession(session);

    const id = ComponentSession.createCustomId("test", "command", session.id);
    return Object.assign(createDiscordInteraction(id, { user, message }), {
        client: runtime.client.client,
        id: "100000000000000031",
        channelId: ctx.channel.id,
        channel: ctx.channel,
        guildId: ctx.guildId,
        guild: ctx.guild,
        member: null
    });
}

describe("InteractionHandler", () => {
    test("runs a registered subcommand as the clicker and replies through the interaction", async () => {
        const command = getCommand(runtime, "tag").getSubcmd("list");
        const actor = createDiscordUser({ id: "100000000000000021" });
        const source = { id: "source" };
        const work = vi.spyOn(command, "handler").mockImplementation(context => {
            expect(context.author).toBe(actor);
            expect(context.msg.author).toBe(actor);
            expect(context.replyMsg).toBe(source);
            expect(context.argsText).toBe("test search");
            expect(context.operation.userId).toBe(actor.id);
            expect(runtime.client.commandHandler.userTracker.hasUser(actor.id)).toBe(true);
            return "Command result";
        });
        const interaction = createCommandClick(
            actionCtx => actionCtx.interactionContext.executeCommand("tag", "list test search"),
            actor,
            source
        );

        await expect(handler.execute(interaction)).resolves.toBe(true);
        expect(work).toHaveBeenCalledOnce();
        expect(interaction.calls).toEqual([
            ["deferReply", { ephemeral: true }],
            ["editReply", expect.objectContaining({ content: "Command result" })]
        ]);
        expect(runtime.client.commandHandler.userTracker.hasUser(actor.id)).toBe(false);
    });

    test("checks subcommand permissions for the clicker, independent of the view context", async () => {
        ctx.perm = runtime.client.permManager.getLevels().owner;
        const command = getCommand(runtime, "tag").getSubcmd("info");
        const work = vi.spyOn(command, "handler");
        const actor = createDiscordUser({ id: "100000000000000022" });
        const interaction = createCommandClick(
            actionCtx => actionCtx.interactionContext.executeCommand("tag", "info test"),
            actor,
            null
        );

        await expect(handler.execute(interaction)).resolves.toBe(true);
        expect(work).not.toHaveBeenCalled();
        expect((await interaction.fetchReply()).content).toContain("Access denied");
    });

    test("rejects registered command clicks when the actor already has the command slot", async () => {
        const command = getCommand(runtime, "ping");
        const work = vi.spyOn(command, "handler");
        const commandHandler = runtime.client.commandHandler;
        const actor = createDiscordUser({ id: "100000000000000023" });
        const interaction = createCommandClick(
            actionCtx => actionCtx.interactionContext.executeCommand("ping"),
            actor,
            null
        );

        await commandHandler.runForUser(actor.id, () => expect(handler.execute(interaction)).resolves.toBe(false));

        expect(work).not.toHaveBeenCalled();
        expect(interaction.calls).toEqual([
            [
                "reply",
                expect.objectContaining({ content: expect.stringContaining("previous command"), ephemeral: true })
            ]
        ]);
    });

    test("edits a command's own response after a click", async () => {
        const command = getCommand(runtime, "ping");
        vi.spyOn(command, "handler").mockImplementation(async context => {
            await context.reply("Working");
            await context.edit("Finished");
        });
        const actor = createDiscordUser({ id: "100000000000000024" });
        const source = { id: "source", edit: vi.fn() };
        const interaction = createCommandClick(
            actionCtx => actionCtx.interactionContext.executeCommand("ping", "", { ephemeral: false }),
            actor,
            source
        );

        await expect(handler.execute(interaction)).resolves.toBe(true);
        expect(interaction.calls).toEqual([
            ["deferReply", { ephemeral: false }],
            ["editReply", expect.objectContaining({ content: "Working" })],
            ["editReply", expect.objectContaining({ content: "Finished" })]
        ]);
        expect(source.edit).not.toHaveBeenCalled();
    });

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

    test("lets one command action opt out of the occupied slot and cancel its own run", async () => {
        const { commandHandler } = runtime.client;
        const start = Date.now();
        let now = start;
        vi.spyOn(Date, "now").mockImplementation(() => now);

        const sharedWork = vi.fn();
        let release, independentOperation;
        const pending = new Promise(resolve => {
            release = resolve;
        });
        const view = createActionView(async actionCtx => {
            switch (actionCtx.interactionContext.componentId.action) {
                case "shared":
                    return await actionCtx.runInteractionCommand(sharedWork);
                case "independent":
                    return await actionCtx.runIndependentInteraction(async () => {
                        independentOperation = actionCtx.operation;
                        const { session } = actionCtx.interactionContext;
                        session.bindOperation(independentOperation);
                        await pending;
                        session.releaseOperation();
                        return true;
                    });
                case "cancel":
                    return await actionCtx.runInteractionCancellation(() => {
                        release();
                        return true;
                    });
                default:
                    return false;
            }
        });
        const session = new ComponentSession(ctx, { view, timeout: 100 });
        handler.registerSession(session);
        const interact = (action, params) =>
            createDiscordInteraction(ComponentSession.createCustomId("test", action, session.id, params), {
                user: ctx.author
            });

        await commandHandler.runForUser(
            ctx.author.id,
            async commandOperation => {
                const shared = interact("shared");
                await expect(handler.execute(shared)).resolves.toBe(false);
                expect(shared.calls).toEqual([
                    [
                        "reply",
                        expect.objectContaining({
                            content: expect.stringContaining("previous command"),
                            ephemeral: true
                        })
                    ]
                ]);
                expect(sharedWork).not.toHaveBeenCalled();

                const running = handler.execute(interact("independent"));

                try {
                    await vi.waitFor(() => expect(independentOperation).toBeDefined());
                    expect(independentOperation).not.toBe(commandOperation);
                    expect(independentOperation.active).toBe(true);

                    now = start + 200;
                    const stale = interact("cancel", { scope: commandOperation.id });
                    await expect(handler.execute(stale)).resolves.toBe(false);
                    expect(independentOperation.signal.aborted).toBe(false);
                    expect(commandOperation.signal.aborted).toBe(false);

                    const delayed = interact("cancel", { scope: independentOperation.id });
                    const deferUpdate = delayed.deferUpdate.bind(delayed);
                    vi.spyOn(delayed, "deferUpdate").mockImplementation(async () => {
                        await deferUpdate();
                        session.releaseOperation();
                        session.bindOperation(commandOperation);
                    });
                    await expect(handler.execute(delayed)).resolves.toBe(false);
                    expect(delayed.calls).toEqual([
                        ["deferUpdate"],
                        [
                            "followUp",
                            expect.objectContaining({ content: expect.stringContaining("expired"), ephemeral: true })
                        ]
                    ]);
                    expect(independentOperation.signal.aborted).toBe(false);
                    expect(commandOperation.signal.aborted).toBe(false);
                    session.releaseOperation();
                    session.bindOperation(independentOperation);

                    const cancel = interact("cancel", { scope: independentOperation.id });
                    await expect(handler.execute(cancel)).resolves.toBe(true);
                    await expect(running).resolves.toBe(true);
                    expect(independentOperation.signal.aborted).toBe(true);
                    expect(independentOperation.active).toBe(false);
                    expect(commandHandler.userTracker.getUser(ctx.author.id).operation).toBe(commandOperation);

                    now = start + 250;
                    expect(handler.getSession(session.id)).toBe(session);
                    now = start + 300;
                    expect(handler.getSession(session.id)).toBeNull();
                } finally {
                    release();
                    await running;
                }
            },
            { onBusy: vi.fn() }
        );
    });

    test("renews an idle deadline only for valid authorized activity", async () => {
        const start = Date.now();
        let now = start;
        vi.spyOn(Date, "now").mockImplementation(() => now);

        const paginator = createPager(100);
        const sent = await paginator.send(ctx);
        const session = paginator.session;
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

    test("keeps the user slot past global timeout when disableTimeout is called dynamically", async () => {
        const start = Date.now();
        let now = start;
        vi.spyOn(Date, "now").mockImplementation(() => now);

        const { commandHandler } = runtime.client;
        const globalLimit = commandHandler.globalTimeLimit;
        let release, activeOp;

        const gate = new Promise(resolve => {
            release = resolve;
        });

        const view = createActionView(actionCtx =>
            actionCtx.runInteractionCommand(async () => {
                activeOp = actionCtx.operation;
                actionCtx.disableTimeout();
                await gate;
                return true;
            })
        );

        const session = new ComponentSession(ctx, { view, timeout: 100 });
        handler.registerSession(session);

        const click = createDiscordInteraction(ComponentSession.createCustomId("test", "go", session.id), {
                user: ctx.author
            }),
            running = handler.execute(click);

        try {
            await vi.waitFor(() => expect(activeOp).toBeDefined());

            now = start + globalLimit * 3 + 1000;
            await commandHandler.userTracker.sweepItems(now);

            expect(commandHandler.userTracker.getUser(ctx.author.id)?.operation).toBe(activeOp);
            expect(activeOp.active).toBe(true);
        } finally {
            release();
            await running;
        }

        expect(commandHandler.userTracker.hasUser(ctx.author.id)).toBe(false);
    });
});
