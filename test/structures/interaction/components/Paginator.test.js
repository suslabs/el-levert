import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { EmbedBuilder } from "discord.js";

import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";

let runtime;
let ComponentSession;
let InteractionModes;
let Paginator;

beforeAll(async () => {
    runtime = await createRuntime({ loadHandlers: true, loadManagers: false, loadVMs: false });
    ({ default: ComponentSession } = await import("../../../../src/structures/interaction/ComponentSession.js"));
    ({ default: InteractionModes } = await import("../../../../src/structures/interaction/InteractionModes.js"));
    ({ default: Paginator } = await import("../../../../src/structures/interaction/components/Paginator.js"));
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

function parsedArgs(values = {}) {
    return { results: new Map(Object.entries(values).map(([name, value]) => [name, { value }])) };
}

describe("Paginator component", () => {
    test("createPaginationRow generates standard 5-button row with correct bounds", () => {
        const firstPageRow = Paginator.createPaginationRow("sess1", 1, 5);
        const firstRowData = firstPageRow.toJSON();

        expect(firstRowData.components).toHaveLength(5);
        expect(firstRowData.components[0].disabled).toBe(true);
        expect(firstRowData.components[1].disabled).toBe(true);
        expect(firstRowData.components[2].disabled).toBe(false);
        expect(firstRowData.components[2].label).toBe("1 / 5");
        expect(firstRowData.components[2].custom_id).toBe("page:jump:sess1");
        expect(firstRowData.components[3].disabled).toBe(false);
        expect(firstRowData.components[4].disabled).toBe(false);

        const midPageRow = Paginator.createPaginationRow("sess1", 3, 5);
        const midRowData = midPageRow.toJSON();

        expect(midRowData.components[0].disabled).toBe(false);
        expect(midRowData.components[1].disabled).toBe(false);
        expect(midRowData.components[2].label).toBe("3 / 5");
        expect(midRowData.components[2].disabled).toBe(false);
        expect(midRowData.components[3].disabled).toBe(false);
        expect(midRowData.components[4].disabled).toBe(false);

        const lastPageRow = Paginator.createPaginationRow("sess1", 5, 5);
        const lastRowData = lastPageRow.toJSON();

        expect(lastRowData.components[0].disabled).toBe(false);
        expect(lastRowData.components[1].disabled).toBe(false);
        expect(lastRowData.components[2].label).toBe("5 / 5");
        expect(lastRowData.components[2].disabled).toBe(false);
        expect(lastRowData.components[3].disabled).toBe(true);
        expect(lastRowData.components[4].disabled).toBe(true);

        const singlePageRow = Paginator.createPaginationRow("sess1", 1, 1);
        expect(singlePageRow.toJSON().components.every(c => c.disabled)).toBe(true);
    });

    test("detects oversized embed on rendered page and converts to file attachment", async () => {
        const mockCtx = {
            commandName: "list",
            parseArgs: parsedArgs,
            handler: {
                getLimits: () => ({
                    embed: [50, null]
                })
            }
        };

        const res = await new Paginator({
            items: ["item1"],
            defaultLimit: 10,
            render: () => ({
                content: "Header:",
                embeds: [new EmbedBuilder().setDescription("B".repeat(100))]
            }),
            formatDump: (items, discord) => (discord ? "**item1**" : "item1"),
            filename: "page.txt"
        }).send(mockCtx);

        expect(res.content).toBe("Header:");
        expect(res.files).toHaveLength(1);
        expect(res.files[0].name).toBe("page.txt");
        expect(res.files[0].attachment.toString()).toBe("item1");
    });

    test("handleInteraction advances paginator.page for author", async () => {
        const updateSpy = vi.fn();
        const paginator = new Paginator({
            items: Array.from({ length: 50 }, (_, i) => `item ${i + 1}`),
            limit: 10,
            render: items => ({ content: `Page content with ${items.length} items` })
        });

        paginator.page = 1;
        paginator.totalPages = 5;
        paginator.totalCount = 50;
        paginator.session = new ComponentSession({ author: { id: "user1" } }, { component: paginator });

        const customId = paginator.buildCustomId("next");
        const ctx = {
            isAuthor: true,
            interactionContext: {
                session: paginator.session,
                componentId: ComponentSession.parseCustomId(customId),
                interaction: {
                    customId,
                    isRepliable: () => true,
                    isModalSubmit: () => false
                }
            },
            update: updateSpy
        };

        const handled = await paginator.handleInteraction(ctx);

        expect(handled).toBe(true);
        expect(paginator.page).toBe(2);
        expect(updateSpy).toHaveBeenCalledOnce();
    });

    test("uses supplied data only for its page and leaves the input spec intact", async () => {
        const ctx = {
            author: { id: "author" },
            commandName: "list",
            parseArgs: () => parsedArgs({ page: 2 }),
            reply: vi.fn()
        };
        const spec = {
            initialData: { page: 2, items: ["preloaded"], totalCount: 20 },
            fetch: vi.fn(),
            render: items => ({ content: items.join(", ") })
        };

        await new Paginator(spec).send(ctx);

        expect(ctx.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "preloaded" }), {});
        expect(spec.fetch).not.toHaveBeenCalled();
        expect(spec.initialData.page).toBe(2);
    });

    test("keeps the current page and controls when Discord rejects the update", async () => {
        const activate = vi.fn();
        const paginator = new Paginator({
            items: ["first", "second"],
            limit: 1,
            render: items => ({ content: items.join(", ") }),
            controls: () => ({ rows: [], activate })
        });

        paginator.page = 1;
        paginator.totalPages = 2;
        paginator.session = new ComponentSession({ author: { id: "author" } }, { component: paginator });

        const customId = paginator.buildCustomId("next");
        const ctx = {
            isAuthor: true,
            interactionContext: {
                session: paginator.session,
                componentId: ComponentSession.parseCustomId(customId),
                interaction: { customId, isModalSubmit: () => false }
            },
            update: vi.fn().mockRejectedValue(new Error("Discord update failed"))
        };

        await expect(paginator.handleInteraction(ctx)).rejects.toThrow("Discord update failed");
        expect(activate).not.toHaveBeenCalled();
        expect(paginator.page).toBe(1);
    });

    test("does not mutate main paginator state on ephemeral non-author interaction", async () => {
        const replySpy = vi.fn();
        const updateSpy = vi.fn();
        const paginator = new Paginator({
            items: Array.from({ length: 50 }, (_, i) => `item ${i + 1}`),
            limit: 10,
            render: items => ({ content: `Page content: ${items.length}` }),
            interactionMode: InteractionModes.ephemeralOthers
        });

        paginator.page = 1;
        paginator.totalPages = 5;
        paginator.totalCount = 50;
        paginator.session = new ComponentSession({ author: { id: "author_user" } }, { component: paginator });

        const customId = paginator.buildCustomId("next");
        const ctx = {
            commandName: "list",
            parseArgs: parsedArgs,
            isAuthor: false,
            isInteraction: true,
            interactionContext: {
                session: paginator.session,
                componentId: ComponentSession.parseCustomId(customId),
                interaction: {
                    customId,
                    user: { id: "other_user" },
                    isRepliable: () => true,
                    isModalSubmit: () => false
                }
            },
            clone: overrides => ({
                ...ctx,
                ...overrides
            }),
            reply: replySpy,
            update: updateSpy
        };

        const handled = await paginator.handleInteraction(ctx);

        expect(handled).toBe(true);
        expect(paginator.page).toBe(1);
        expect(updateSpy).not.toHaveBeenCalled();
        expect(replySpy).toHaveBeenCalledOnce();
        expect(replySpy.mock.calls[0][1]).toEqual({ ephemeral: true });
    });

    test("supports array/total/count fetch results, clamps out-of-range fetch pages, and sets paginator.totalCount", async () => {
        const ctx = {
            author: { id: "author" },
            commandName: "items",
            parseArgs: () => parsedArgs({ page: 5 }),
            reply: vi.fn()
        };

        const fetch = vi.fn(async ({ page }) => ({
            items: page > 2 ? [] : Array.from({ length: 10 }, (_, i) => `p${page}-${i}`),
            total: 20
        }));

        const paginator = new Paginator({
            limit: 10,
            fetch,
            render: (items, info) => ({ content: `${info.page}/${info.totalPages}:${items[0]}` })
        });

        await paginator.send(ctx);

        expect(fetch).toHaveBeenCalledTimes(2);
        expect(paginator.page).toBe(2);
        expect(paginator.totalCount).toBe(20);
        expect(ctx.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "2/2:p2-0" }), {});

        const bareCtx = {
            author: { id: "author" },
            commandName: "items",
            parseArgs: parsedArgs,
            reply: vi.fn()
        };

        await expect(
            new Paginator({
                fetch: async () => ["only-a", "only-b"],
                render: (items, info) => `${info.totalCount}:${items.join(",")}`
            }).send(bareCtx)
        ).resolves.toBe("2:only-a,only-b");
    });

    test("forwards targetPage to ephemeral ctx and skips deferUpdate when non-repliable", async () => {
        const deferUpdate = vi.fn();
        const paginator = new Paginator({ items: ["a", "b"], limit: 1 });
        paginator.page = 1;
        paginator.totalPages = 2;
        paginator.session = new ComponentSession({ author: { id: "author" } }, { component: paginator });

        const prevId = paginator.buildCustomId("prev");
        const nonRepliableCtx = {
            isAuthor: true,
            interactionContext: {
                session: paginator.session,
                componentId: ComponentSession.parseCustomId(prevId),
                interaction: {
                    isRepliable: () => false,
                    isModalSubmit: () => false,
                    replied: false,
                    deferred: false,
                    deferUpdate
                }
            }
        };

        await expect(paginator.handleInteraction(nonRepliableCtx)).resolves.toBe(true);
        expect(deferUpdate).not.toHaveBeenCalled();

        const seen = [];
        const multiPaginator = new Paginator({
            items: ["a", "b", "c", "d", "e", "f"],
            limit: 2,
            render: (_items, info, renderCtx) => {
                seen.push({
                    pageInfo: info.page,
                    pageOpt: renderCtx.page
                });
                return { content: "ok" };
            }
        });
        multiPaginator.page = 1;
        multiPaginator.totalPages = 3;
        multiPaginator.totalCount = 6;
        multiPaginator.session = new ComponentSession({ author: { id: "author_user" } }, { component: multiPaginator });

        const nextId = multiPaginator.buildCustomId("next");
        const ctx = {
            commandName: "list",
            arg: () => undefined,
            options: {},
            isAuthor: false,
            interactionContext: {
                session: multiPaginator.session,
                componentId: ComponentSession.parseCustomId(nextId),
                interaction: {
                    customId: nextId,
                    user: { id: "other_user" },
                    isRepliable: () => true,
                    isModalSubmit: () => false
                }
            },
            clone: overrides => ({ ...ctx, ...overrides }),
            reply: vi.fn()
        };

        await multiPaginator.handleInteraction(ctx);
        expect(seen).toEqual([{ pageInfo: 2, pageOpt: 2 }]);
    });

    test("getArguments provides page, limit, and all options with kebab-case aliases", () => {
        const args = Paginator.getArguments({ defaultLimit: 5 });
        expect(args).toHaveLength(3);

        const [pageArg, limitArg, allArg] = args;

        expect(pageArg.name).toBe("page");
        expect(pageArg.type).toBe("integer");
        expect(pageArg.aliases).toContain("p");

        expect(limitArg.name).toBe("limit");
        expect(limitArg.type).toBe("integer");
        expect(limitArg.defaultValue).toBe(5);
        expect(limitArg.aliases).toContain("l");

        expect(allArg.name).toBe("all");
        expect(allArg.type).toBe("boolean");
        expect(allArg.aliases).toContain("a");

        const [customPage, customLimit, customAll] = Paginator.getArguments({
            pageName: "questPage",
            limitName: "pageSize",
            allName: "showAll"
        });

        expect(customPage.aliases).toEqual(["p", "quest-page"]);
        expect(customLimit.aliases).toEqual(["l", "page-size"]);
        expect(customAll.aliases).toEqual(["a", "show-all"]);
    });

    test("getOptions resolves options from parseArgs, legacy ctx.arg, and _all suffixes", () => {
        const mockCtx = {
            commandName: "list",
            parseArgs: () => parsedArgs({ page: 2, limit: 15, all: false })
        };

        expect(Paginator.getOptions(mockCtx, { defaultLimit: 10, maxLimit: 50 })).toEqual({
            page: 2,
            limit: 15,
            offset: 15,
            all: false
        });

        expect(
            Paginator.getOptions({
                commandName: "list_all",
                parseArgs: parsedArgs
            }).all
        ).toBe(true);

        const legacyCtx = {
            commandName: "items",
            arg: name => ({ page: 3, limit: 20, all: true })[name]
        };

        expect(
            Paginator.getOptions(legacyCtx, {
                pageName: "questPage",
                limitName: "pageSize",
                allName: "showAll"
            })
        ).toEqual({ page: 3, limit: 20, offset: 40, all: true });
    });

    test("dumpAll and renderPage handle null ctx.handler limits and oversized dumps", async () => {
        const smallHandlerCtx = {
            handler: {
                getLimits: () => ({
                    embed: [50, null]
                })
            }
        };

        const fitRes = await Paginator.dumpAll(
            { handler: null },
            {
                items: ["one", "two", "three"],
                formatDump: items => items.join("\n"),
                dumpHeader: "All items:"
            }
        );

        expect(fitRes.content).toBe("All items:");
        expect(fitRes.embeds).toHaveLength(1);
        expect(fitRes.embeds[0].data.description).toBe("one\ntwo\nthree");
        expect(fitRes.files).toBeUndefined();

        const formatSpy = vi.fn((items, discord) => (discord ? "**" + "A".repeat(100) + "**" : "A".repeat(100)));

        const fileRes = await Paginator.dumpAll(smallHandlerCtx, {
            items: ["item"],
            formatDump: formatSpy,
            dumpHeader: "All items:",
            filename: "export.txt"
        });

        expect(formatSpy).toHaveBeenCalledWith(["item"], true, smallHandlerCtx);
        expect(formatSpy).toHaveBeenCalledWith(["item"], false, smallHandlerCtx);
        expect(fileRes.content).toBe("All items:");
        expect(fileRes.files).toHaveLength(1);
        expect(fileRes.files[0].name).toBe("export.txt");
        expect(fileRes.files[0].attachment.toString()).toBe("A".repeat(100));

        const overflowRes = await Paginator.renderPage(
            { handler: null },
            {
                render: () => ({
                    content: "Header:",
                    embeds: [
                        new EmbedBuilder().addFields(
                            Array.from({ length: 5 }, (_, i) => ({ name: `F${i}`, value: "A".repeat(1000) }))
                        )
                    ]
                }),
                formatDump: items => items.join("\n"),
                filename: "overflow.txt"
            },
            ["x"],
            { page: 1 }
        );

        expect(overflowRes.content).toBe("Header:");
        expect(overflowRes.files).toHaveLength(1);
        expect(overflowRes.files[0].name).toBe("overflow.txt");
    });
});
