import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { EmbedBuilder } from "discord.js";

import TextCommand from "../../../src/structures/command/TextCommand.js";
import ComponentSession from "../../../src/structures/interaction/ComponentSession.js";
import InteractionModes from "../../../src/structures/interaction/InteractionModes.js";

import { TextFormats } from "../../../src/structures/text/TextFormats.js";

import Util from "../../../src/util/Util.js";

import { createDiscordInteraction, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";
import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand
} from "../../helpers/commandHarness.js";

let runtime, handler, command;
let AttachmentComponent, ContentComponent, EmbedComponent, ListDetail, PageView, Paginator, ReplyView;

beforeAll(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true, config: { maxFileSize: 32 * Util.dataBytes.megabyte } });
    AttachmentComponent = (await import("../../../src/structures/components/AttachmentComponent.js")).default;
    ContentComponent = (await import("../../../src/structures/components/ContentComponent.js")).default;
    EmbedComponent = (await import("../../../src/structures/components/EmbedComponent.js")).default;
    ListDetail = (await import("../../../src/structures/views/ListDetail.js")).default;
    PageView = (await import("../../../src/structures/views/PageView.js")).default;
    Paginator = (await import("../../../src/structures/components/Paginator.js")).default;
    ReplyView = (await import("../../../src/structures/views/ReplyView.js")).default;
    handler = runtime.client.interactionHandler;
    command = getCommand(runtime, "tag").getSubcmd("list");
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

function context(args = "", msg = createDiscordMessage(args)) {
    return createDiscordCommandContext(command, args, { msg, handler: runtime.client.commandHandler });
}

function buttonsOf(msg) {
    return msg.components.flatMap(row => row.toJSON().components);
}

function buttonId(msg, label) {
    return buttonsOf(msg).find(button => button.label === label).custom_id;
}

function pageId(msg, action) {
    return buttonsOf(msg).find(button => ComponentSession.parseCustomId(button.custom_id).action === action).custom_id;
}

function holdUpdate(interaction) {
    let resume;
    const pending = new Promise(resolve => {
        resume = resolve;
    });

    const update = interaction.update;
    vi.spyOn(interaction, "update").mockImplementation(async data => {
        await pending;
        return await update(data);
    });
    return resume;
}

describe("Paginator", () => {
    test("lays out five navigation buttons and disables actions at the bounds", () => {
        const row = (page, total) =>
            Util.first(Paginator.createPaginationRow("sess1", page, total).render().components);
        const first = row(1, 5).toJSON().components;
        const middle = row(3, 5).toJSON().components;
        const last = row(5, 5).toJSON().components;

        expect(first.map(button => button.disabled)).toEqual([true, true, false, false, false]);
        expect(first).toContainEqual(expect.objectContaining({ label: "1 / 5", custom_id: "page:jump:sess1" }));
        expect(middle.every(button => !button.disabled)).toBe(true);
        expect(last.map(button => button.disabled)).toEqual([false, false, false, true, true]);
        expect(
            row(1, 1)
                .toJSON()
                .components.every(button => button.disabled)
        ).toBe(true);
    });

    test("reads declared arguments and treats export as an explicit option", () => {
        const args = Paginator.getArguments({ pageName: "questPage", limitName: "pageSize", allName: "showAll" });
        const [page, limit, all] = args;

        expect(page.aliases).toEqual(["p", "quest-page"]);
        expect(limit.aliases).toEqual(["l", "page-size"]);
        expect(all.aliases).toEqual(["a", "show-all"]);
        expect(Paginator.getOptions(context("--page 3 --limit 15 --all"))).toEqual({
            page: 3,
            limit: 15,
            offset: 30,
            all: true
        });
        expect(Paginator.getOptions(context().clone({ commandName: "install" })).all).toBe(false);
    });

    test("applies defaults without a bound command and reports declared option failures", () => {
        expect(Paginator.getOptions(context().clone({ command: null }), { limit: 4 })).toEqual({
            page: 1,
            limit: 4,
            offset: 0,
            all: false
        });
        class PlainCommand extends TextCommand {
            handler() {}
        }

        expect(
            Paginator.getOptions(context().clone({ command: new PlainCommand({ name: "plain" }) }), { limit: 4 })
        ).toEqual({
            page: 1,
            limit: 4,
            offset: 0,
            all: false
        });
        expect(Paginator.getOptions(context(), { defaultLimit: 7 }).limit).toBe(7);
        expect(() => Paginator.getOptions(context('--limit "unfinished'))).toThrow("Unclosed quote");
        expect(() => Paginator.getOptions(context("--limit invalid"))).toThrow("limit: Invalid integer");
        expect(() => Paginator.getOptions(context("--all false --all true"))).toThrow("Duplicate option: all");
    });

    test("uses initial data, then clamps and refetches the last page after data shrinks", async () => {
        let items = ["one", "two", "three"];
        const fetch = vi.fn(({ offset, limit }) => ({
            items: items.slice(offset, offset + limit),
            totalCount: items.length
        }));
        const initialData = Object.freeze({ page: 3, items: ["three"], totalCount: 3 });
        const view = new PageView({ limit: 1, fetch, initialData, render: entries => entries.join(", ") });
        const ctx = context("--page 3");

        const sent = await view.send(ctx);
        expect(sent.content).toBe("three");
        expect(fetch).not.toHaveBeenCalled();

        items = ["last valid item"];
        const prev = createDiscordInteraction(pageId(sent, "prev"), { user: ctx.author, message: sent });
        await expect(handler.execute(prev)).resolves.toBe(true);

        expect(fetch.mock.calls.map(([request]) => request.page)).toEqual([2, 1]);
        expect(view.paginator.page).toBe(1);
        expect(view.paginator.totalCount).toBe(1);
        expect(view.session.message.content).toBe("last valid item");
        expect(view.session.message.components).toEqual([]);
        expect(initialData.page).toBe(3);
    });

    test("runs navigation in order while a jump modal and a private view can respond", async () => {
        const view = new PageView({ items: ["one", "two", "three"], limit: 1, render: items => Util.first(items) });
        const ctx = context();
        const sent = await view.send(ctx);
        const user = createDiscordUser({ id: "visitor" });
        const fork = createDiscordInteraction(pageId(sent, "next"), { user, message: sent });
        await expect(handler.execute(fork)).resolves.toBe(true);
        const privateMsg = await fork.fetchReply();

        const nextId = pageId(sent, "next");
        const first = createDiscordInteraction(nextId, { user: ctx.author, message: sent });
        const second = createDiscordInteraction(nextId, { user: ctx.author, message: sent });
        const resume = holdUpdate(first);
        const firstAction = handler.execute(first);
        const secondAction = handler.execute(second);

        try {
            expect(second.calls).toEqual([["deferUpdate"]]);

            const jump = createDiscordInteraction(pageId(sent, "jump"), { user: ctx.author, message: sent });
            await expect(handler.execute(jump)).resolves.toBe(true);
            expect(Util.first(jump.calls)[0]).toBe("showModal");

            const privatePrev = createDiscordInteraction(pageId(privateMsg, "prev"), { user, message: privateMsg });
            await expect(handler.execute(privatePrev)).resolves.toBe(true);
            expect((await privatePrev.fetchReply()).content).toBe("one");
            expect(view.paginator.page).toBe(1);
        } finally {
            resume();
        }

        await expect(Promise.all([firstAction, secondAction])).resolves.toEqual([true, true]);
        expect((await first.fetchReply()).content).toBe("two");
        expect(view.session.message.content).toBe("three");
        expect(view.paginator.page).toBe(3);
    });

    test("expires a waiting action before it can change the view", async () => {
        const now = Date.now();
        const clock = vi.spyOn(Date, "now").mockReturnValue(now);

        try {
            const view = new PageView({
                items: ["one", "two", "three"],
                limit: 1,
                render: items => Util.first(items),
                timeout: 100
            });
            const ctx = context();
            const sent = await view.send(ctx);
            const nextId = pageId(sent, "next");
            const first = createDiscordInteraction(nextId, { user: ctx.author, message: sent });
            const second = createDiscordInteraction(nextId, { user: ctx.author, message: sent });
            const resume = holdUpdate(first);

            const firstAction = handler.execute(first);
            const secondAction = handler.execute(second);
            clock.mockReturnValue(now + 100);
            resume();

            await expect(Promise.all([firstAction, secondAction])).resolves.toEqual([true, false]);
            expect(view.session.active).toBe(false);
            expect(view.paginator.page).toBe(2);
            expect(second.calls).toEqual([
                ["deferUpdate"],
                ["followUp", expect.objectContaining({ content: expect.stringContaining("expired"), ephemeral: true })]
            ]);
        } finally {
            clock.mockRestore();
        }
    });

    test("rejects malformed fetch results before creating a session", async () => {
        const view = new PageView({ fetch: () => ({ items: ["one"], totalCount: 0 }), render: () => "list" });
        await expect(view.send(context())).rejects.toThrow("Invalid pagination result");
        expect(view.session).toBeNull();
    });

    test("releases the registration if an interactive reply fails to send", async () => {
        const view = new PageView({ items: ["one", "two"], limit: 1, render: items => Util.first(items) });
        const broken = createDiscordMessage("", { reply: vi.fn().mockRejectedValue(new Error("Discord send failed")) });
        const before = handler.tracker.size;

        await expect(view.send(context("", broken))).rejects.toThrow("Discord send failed");
        expect(view.session).toBeNull();
        expect(handler.tracker.size).toBe(before);
    });

    test("uses the configured display budget for previews and exports", async () => {
        const { variant } = await import("../../../src/structures/text/format.js");
        const ctx = context();
        const renderer = runtime.client.replyDelivery.renderer;
        const previous = renderer.getLimits().embed.chars;
        renderer.setLimits({ embedCharLimit: 50 });

        try {
            const spec = {
                items: ["item"],
                render: () => ({ content: "Header", embeds: [new EmbedBuilder().setDescription("x".repeat(100))] }),
                formatDump: () => variant({ [TextFormats.discord]: "x".repeat(100) }, "item"),
                filename: "export.txt",
                dumpHeader: "Results"
            };

            const typed = {
                ...spec,
                render: () =>
                    new ReplyView([
                        new ContentComponent("Typed header"),
                        new EmbedComponent({ description: "x".repeat(100) })
                    ])
            };

            const rawPage = await new PageView(spec).send(ctx);
            const typedPage = await new PageView(typed).send(ctx);
            const exportView = await Paginator.dumpAll(ctx, spec);

            for (const view of [rawPage, typedPage, exportView]) {
                const out = renderer.render(view);
                const file = Util.first(out.files);
                expect(file.name).toBe("export.txt");
                expect(file.attachment.toString()).toBe("item");
            }

            expect(renderer.render(typedPage).content).toBe("Typed header");
        } finally {
            renderer.setLimits({ embedCharLimit: previous });
        }
    });

    test("reuses the rendered header after inspecting a page", async () => {
        const [{ default: TextFormatter }, { default: TextOperations }, { default: builtinTextFormats }] =
            await Promise.all([
                import("../../../src/structures/text/TextFormatter.js"),
                import("../../../src/structures/text/TextOperations.js"),
                import("../../../src/structures/text/formats/index.js")
            ]);
        const emit = vi.fn(TextOperations.literal.emit);
        const formatter = new TextFormatter({
            operations: [{ ...TextOperations, literal: { ...TextOperations.literal, emit } }],
            formats: builtinTextFormats
        });
        const header = formatter.helpers.literal("Header");
        const body = formatter.helpers.literal("Body");
        const spec = {
            items: ["item"],
            render: () => ReplyView.withEmbed(header, { description: body }),
            formatDump: () => "Item"
        };

        const view = await new PageView(spec).send(context());
        const out = runtime.client.replyDelivery.renderer.render(view);

        expect(out.content).toBe("Header");
        expect(out.embeds[0].description).toBe("Body");
        expect(emit.mock.calls.map(([text]) => text)).toEqual(["Header", "Body"]);
    });
});

describe("ListDetail", () => {
    test("lets two busy users navigate a shared view and select a result", async () => {
        const ctx = context();
        const visitor = createDiscordUser({ id: "visitor" });
        const list = new ListDetail({
            items: ["one", "two", "three"],
            limit: 1,
            render: items => Util.first(items),
            renderItem: item => `Detail ${item}`,
            interactionMode: InteractionModes.anyone
        });
        const sent = await list.send(ctx);
        const commandHandler = runtime.client.commandHandler;
        const onBusy = vi.fn();

        const useControls = async () => {
            const nextId = pageId(sent, "next");
            const ownerNext = createDiscordInteraction(nextId, { user: ctx.author, message: sent });
            const visitorNext = createDiscordInteraction(nextId, { user: visitor, message: sent });
            const resume = holdUpdate(ownerNext);
            const navigation = Promise.all([handler.execute(ownerNext), handler.execute(visitorNext)]);

            try {
                expect(visitorNext.calls).toEqual([["deferUpdate"]]);
                const jump = createDiscordInteraction(pageId(sent, "jump"), { user: visitor, message: sent });
                await expect(handler.execute(jump)).resolves.toBe(true);
                expect(jump.calls[0][0]).toBe("showModal");
            } finally {
                resume();
            }

            await expect(navigation).resolves.toEqual([true, true]);
            expect(list.paginator.page).toBe(3);

            const msg = list.session.message;
            const pick = createDiscordInteraction(buttonId(msg, "1"), { user: visitor, message: msg });
            await expect(handler.execute(pick)).resolves.toBe(true);
            expect(list.session.message.content).toBe("Detail three");
            expect(commandHandler.userTracker.hasUser(ctx.author.id)).toBe(true);
            expect(commandHandler.userTracker.hasUser(visitor.id)).toBe(true);
        };

        await commandHandler.runForUser(
            ctx.author.id,
            () => commandHandler.runForUser(visitor.id, useControls, { onBusy }),
            { onBusy }
        );
        expect(onBusy).not.toHaveBeenCalled();
    });

    test("forks the root including its picker, keeps the original author, and shares attachment bytes", async () => {
        const bytes = Buffer.alloc(16 * Util.dataBytes.megabyte);
        const attachment = new AttachmentComponent(bytes, "data.bin");
        const list = new ListDetail({
            items: ["alpha", "beta", "gamma"],
            limit: 2,
            render: entries => new ReplyView([new ContentComponent(entries.join(", ")), attachment]),
            renderItem: entry => `Detail ${entry}`,
            backLabel: "Results"
        });
        const ctx = context();
        const sent = await list.send(ctx);
        const publicSession = list.session;
        const publicPick = buttonId(sent, "2");

        const outsider = createDiscordUser({ id: "other-user" });
        const next = createDiscordInteraction(pageId(sent, "next"), { user: outsider, message: sent });
        await expect(handler.execute(next)).resolves.toBe(true);
        expect(next.calls.map(([action]) => action)).toEqual(["deferReply", "editReply"]);
        expect(next.calls[0][1]).toEqual({ ephemeral: true });

        const privateMsg = await next.fetchReply();
        const privatePick = buttonId(privateMsg, "1");
        const privateSession = handler.getSession(ComponentSession.parseCustomId(privatePick).sessionId);

        expect(privateSession).not.toBe(publicSession);
        expect(privateSession.context.author).toBe(ctx.author);
        expect(privateSession.ownerId).toBe(outsider.id);
        expect(privateSession.message).toBe(privateMsg);
        expect(list.paginator.page).toBe(1);
        expect(privateSession.view.paginator.page).toBe(2);
        expect(Util.first(sent.files).attachment).toBe(bytes);
        expect(Util.first(privateMsg.files).attachment).toBe(bytes);

        const pickPrivate = createDiscordInteraction(privatePick, { user: outsider, message: privateMsg });
        await expect(handler.execute(pickPrivate)).resolves.toBe(true);
        expect(privateSession.message.content).toBe("Detail gamma");
        expect(buttonId(privateSession.message, "Results")).toContain(privateSession.id);

        await privateSession.view.destroy();
        const [kind, disabled] = pickPrivate.calls.at(-1);
        expect(kind).toBe("editReply");
        expect(disabled.components.flatMap(row => row.components).every(button => button.disabled)).toBe(true);

        const pickPublic = createDiscordInteraction(publicPick, { user: ctx.author, message: sent });
        await expect(handler.execute(pickPublic)).resolves.toBe(true);
        expect(publicSession.message.content).toBe("Detail beta");
    });

    test("uses the displayed choices for a waiting pick when a page update fails", async () => {
        const list = new ListDetail({
            items: ["first", "second"],
            limit: 1,
            render: entries => Util.first(entries),
            renderItem: entry => `Detail ${entry}`
        });
        const ctx = context();
        const sent = await list.send(ctx);
        const failed = createDiscordInteraction(pageId(sent, "next"), { user: ctx.author, message: sent });
        const resume = holdUpdate(failed);
        vi.spyOn(sent, "edit").mockRejectedValueOnce(new Error("Discord edit failed"));
        const pick = createDiscordInteraction(buttonId(sent, "1"), { user: ctx.author, message: sent });

        const firstAction = handler.execute(failed);
        const secondAction = handler.execute(pick);
        resume();

        await expect(Promise.all([firstAction, secondAction])).resolves.toEqual([false, true]);
        expect(list.paginator.page).toBe(1);
        expect(list.session.message.content).toBe("Detail first");
        expect(pick.calls.map(([kind]) => kind)).toEqual(["deferUpdate", "editReply"]);
    });

    test("checks a waiting pick against the choices from the completed page update", async () => {
        const list = new ListDetail({
            items: ["first", "second"],
            limit: 1,
            render: items => Util.first(items),
            renderItem: item => `Detail ${item}`
        });
        const ctx = context();
        const sent = await list.send(ctx);
        const next = createDiscordInteraction(pageId(sent, "next"), { user: ctx.author, message: sent });
        const pick = createDiscordInteraction(buttonId(sent, "1"), { user: ctx.author, message: sent });
        const resume = holdUpdate(next);

        const firstAction = handler.execute(next);
        const secondAction = handler.execute(pick);
        resume();

        await expect(Promise.all([firstAction, secondAction])).resolves.toEqual([true, false]);
        expect(list.session.message.content).toBe("second");
        expect(pick.calls).toEqual([["deferUpdate"]]);
    });

    test("expires the previous picker choices when refreshed results are empty", async () => {
        let items = ["one", "two"];
        const list = new ListDetail({
            limit: 1,
            fetch: ({ offset, limit }) => ({ items: items.slice(offset, offset + limit), totalCount: items.length }),
            render: entries => Util.first(entries),
            renderItem: item => `Detail ${item}`,
            emptyMessage: "No results"
        });
        const ctx = context();
        const sent = await list.send(ctx);
        const staleId = buttonId(sent, "1");

        items = [];
        const next = createDiscordInteraction(pageId(sent, "next"), { user: ctx.author, message: sent });
        await expect(handler.execute(next)).resolves.toBe(true);
        expect(list.session.message.content).toBe("No results");

        const stale = createDiscordInteraction(staleId, { user: ctx.author, message: sent });
        await expect(handler.execute(stale)).resolves.toBe(false);
        expect(stale.calls).toEqual([["deferUpdate"]]);
    });

    test("binds an acknowledged private fork to its own response webhook", async () => {
        const InteractionContext = (await import("../../../src/structures/interaction/InteractionContext.js")).default;
        const list = new ListDetail({
            items: ["first", "second"],
            limit: 1,
            render: items => Util.first(items),
            renderItem: item => item
        });
        const ctx = context();
        const sent = await list.send(ctx);
        const customId = pageId(sent, "next");
        const user = createDiscordUser({ id: "visitor" });
        const interaction = createDiscordInteraction(customId, { user, message: sent });
        const componentId = ComponentSession.parseCustomId(customId);
        const interactionContext = new InteractionContext({
            interaction,
            componentId,
            delivery: runtime.client.replyDelivery,
            session: list.session
        });
        await interactionContext.deferUpdate();

        const msg = await list.fork(ctx.clone({ interactionContext }), { page: 2 });
        const sessionId = ComponentSession.parseCustomId(buttonId(msg, "1")).sessionId;
        const fork = handler.getSession(sessionId);
        expect(interaction.calls.map(([action]) => action)).toEqual(["deferUpdate", "followUp"]);
        expect(msg.id).not.toBe(sent.id);
        expect(fork.message).toBe(msg);
        expect(fork.ownerId).toBe(user.id);

        await fork.view.destroy();
        const [kind, id, edited] = interaction.calls.at(-1);
        expect(kind).toBe("webhook.editMessage");
        expect(id).toBe(msg.id);
        expect(edited.components.flatMap(row => row.components).every(button => button.disabled)).toBe(true);
        expect(handler.getSession(sessionId)).toBeNull();
    });
});
