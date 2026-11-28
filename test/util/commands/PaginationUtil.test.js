import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;
let PaginationUtil;

beforeAll(async () => {
    runtime = await createRuntime({ loadHandlers: true, loadManagers: false, loadVMs: false });
    ({ default: PaginationUtil } = await import("../../../src/util/commands/PaginationUtil.js"));
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

function parsedArgs(values = {}) {
    return { results: new Map(Object.entries(values).map(([name, value]) => [name, { value }])) };
}

describe("PaginationUtil", () => {
    test("getPaginationArguments provides page, limit, and all options", () => {
        const args = PaginationUtil.getPaginationArguments({ defaultLimit: 5 });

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
    });

    test("getPaginationOptions resolves options from context", () => {
        const mockCtx = {
            commandName: "list",
            parseArgs: () => parsedArgs({ page: 2, limit: 15, all: false })
        };

        const opts = PaginationUtil.getPaginationOptions(mockCtx, { defaultLimit: 10, maxLimit: 50 });

        expect(opts.page).toBe(2);
        expect(opts.limit).toBe(15);
        expect(opts.offset).toBe(15);
        expect(opts.all).toBe(false);
    });

    test("getPaginationOptions detects _all alias in commandName", () => {
        const mockCtx = {
            commandName: "list_all",
            parseArgs: parsedArgs
        };

        const opts = PaginationUtil.getPaginationOptions(mockCtx);
        expect(opts.all).toBe(true);
    });

    test("adds kebab-case aliases, falls back to ctx.arg and standard option names", () => {
        const [pageArg, limitArg, allArg] = PaginationUtil.getPaginationArguments({
            pageName: "questPage",
            limitName: "pageSize",
            allName: "showAll"
        });

        expect(pageArg.aliases).toEqual(["p", "quest-page"]);
        expect(limitArg.aliases).toEqual(["l", "page-size"]);
        expect(allArg.aliases).toEqual(["a", "show-all"]);

        const legacyCtx = {
            commandName: "items",
            arg: name => ({ page: 3, limit: 20, all: true })[name]
        };

        expect(
            PaginationUtil.getPaginationOptions(legacyCtx, {
                pageName: "questPage",
                limitName: "pageSize",
                allName: "showAll"
            })
        ).toEqual({ page: 3, limit: 20, offset: 40, all: true });
    });

    test("dumpAll generates embed when output fits within limit", async () => {
        const mockCtx = {
            handler: {
                getLimits: () => ({
                    embed: [4096, null]
                })
            }
        };

        const res = await PaginationUtil.dumpAll(mockCtx, {
            items: ["one", "two", "three"],
            formatDump: items => items.join("\n"),
            dumpHeader: "All items:"
        });

        expect(res.content).toBe("All items:");
        expect(res.embeds).toHaveLength(1);
        expect(res.embeds[0].data.description).toBe("one\ntwo\nthree");
        expect(res.files).toBeUndefined();
    });

    test("dumpAll generates file attachment when output exceeds limit", async () => {
        const mockCtx = {
            handler: {
                getLimits: () => ({
                    embed: [50, null]
                })
            }
        };

        const longText = "A".repeat(100);

        const res = await PaginationUtil.dumpAll(mockCtx, {
            items: [longText],
            formatDump: items => items.join("\n"),
            dumpHeader: "All items:",
            filename: "export.txt"
        });

        expect(res.content).toBe("All items:");
        expect(res.files).toHaveLength(1);
        expect(res.files[0].name).toBe("export.txt");
    });

    test("dumpAll requests discord = false formatting when output exceeds embed limits", async () => {
        const mockCtx = {
            handler: {
                getLimits: () => ({
                    embed: [50, null]
                })
            }
        };

        const formatSpy = vi.fn((items, discord) => (discord ? "**" + "A".repeat(100) + "**" : "A".repeat(100)));

        const res = await PaginationUtil.dumpAll(mockCtx, {
            items: ["item"],
            formatDump: formatSpy,
            dumpHeader: "All items:",
            filename: "export.txt"
        });

        expect(formatSpy).toHaveBeenCalledWith(["item"], true, mockCtx);
        expect(formatSpy).toHaveBeenCalledWith(["item"], false, mockCtx);
        expect(res.content).toBe("All items:");
        expect(res.files).toHaveLength(1);
        expect(res.files[0].attachment.toString()).toBe("A".repeat(100));
    });
});
