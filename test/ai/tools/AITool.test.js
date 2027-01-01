import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;
let AITool,
    AIToolRegistry,
    OverclockTool,
    HttpRequestTool,
    FindUsersTool,
    SearchMessagesTool,
    SearchGameDocsTool,
    ReadQuestTool,
    SearchQuestsTool,
    SearchRecipesTool,
    SearchTagsTool,
    WebSearchBase,
    SearchImagesTool,
    SearchWebTool,
    AISession,
    AIRequest,
    AICallLedger,
    AIEfforts,
    AIPhases,
    AIToolPolicy,
    AIToolScopes,
    Modpack,
    ToolParams,
    AbortContext,
    Util,
    AIError;
let errorSpy, searchSpy, searchImagesSpy;

function createToolClass(overrides = {}) {
    return class SampleTool extends AITool {
        static info = {
            name: "sample_tool",
            emoji: "🧪",
            phase: AIPhases.thinking,
            description: "Sample tool.",
            ...overrides.info
        };

        static defaultLimit = 5;
        static maxLimit = 8;

        getStatus() {
            return "Running sample";
        }

        execute(args) {
            return args;
        }
    };
}

function createSession(overrides = {}) {
    const { effort, modpack, toolPolicy, stepController, runToolCalls, toolTimeout, ...rest } = overrides;

    const session = new AISession(new AIRequest({}), {
        timeLimit: typeof toolTimeout === "number" ? toolTimeout : 5000
    });

    session.effort = effort ?? AIEfforts.research;

    if (modpack !== undefined) {
        session.modpack = modpack;
    }

    if (toolPolicy != null) {
        session.toolPolicy = toolPolicy;
    }

    if (stepController != null) {
        session._stepController = stepController;
    }

    if (typeof runToolCalls === "function") {
        vi.spyOn(session, "runToolCalls").mockImplementation(runToolCalls);
    } else {
        vi.spyOn(session, "runToolCalls").mockResolvedValue([{ results: [] }]);
    }

    if (typeof toolTimeout === "function") {
        vi.spyOn(session, "toolTimeout").mockImplementation(toolTimeout);
    } else {
        vi.spyOn(session, "toolTimeout").mockReturnValue(5000);
    }

    return Object.assign(session, rest);
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadVMs: false,
        config: { features: { ai: true, eval: false } },
        auth: { geminiKey: "test-key", tavilyKey: "tavily-key" }
    });

    ({ default: AITool } = await import("../../../src/ai/tools/AITool.js"));
    ({ default: AIToolRegistry } = await import("../../../src/ai/AIToolRegistry.js"));
    ({ default: OverclockTool } = await import("../../../src/ai/tools/misc/OverclockTool.js"));
    ({ default: HttpRequestTool } = await import("../../../src/ai/tools/web/HttpRequestTool.js"));
    ({ default: FindUsersTool } = await import("../../../src/ai/tools/discord/FindUsersTool.js"));
    ({ default: SearchMessagesTool } = await import("../../../src/ai/tools/discord/SearchMessagesTool.js"));
    ({ default: SearchGameDocsTool } = await import("../../../src/ai/tools/sources/docs/SearchGameDocsTool.js"));
    ({ default: ReadQuestTool } = await import("../../../src/ai/tools/sources/questbook/ReadQuestTool.js"));
    ({ default: SearchQuestsTool } = await import("../../../src/ai/tools/sources/questbook/SearchQuestsTool.js"));
    ({ default: SearchRecipesTool } = await import("../../../src/ai/tools/sources/recipes/SearchRecipesTool.js"));
    ({ default: SearchTagsTool } = await import("../../../src/ai/tools/tag/SearchTagsTool.js"));
    ({ default: WebSearchBase } = await import("../../../src/ai/tools/web/search/WebSearchBase.js"));
    ({ default: SearchImagesTool } = await import("../../../src/ai/tools/web/search/SearchImagesTool.js"));
    ({ default: SearchWebTool } = await import("../../../src/ai/tools/web/search/SearchWebTool.js"));
    ({ default: AISession } = await import("../../../src/ai/AISession.js"));
    ({ default: AIRequest } = await import("../../../src/structures/ai/AIRequest.js"));
    ({ default: AICallLedger } = await import("../../../src/structures/ai/AICallLedger.js"));
    ({ default: AIEfforts } = await import("../../../src/structures/ai/AIEfforts.js"));
    ({ default: AIPhases } = await import("../../../src/structures/ai/AIPhases.js"));
    ({ default: AIToolPolicy } = await import("../../../src/ai/AIToolPolicy.js"));
    ({ default: AIToolScopes } = await import("../../../src/structures/ai/AIToolScopes.js"));
    ({ default: Modpack } = await import("../../../src/structures/modpack/Modpack.js"));
    ({ default: ToolParams } = await import("../../../src/util/ai/ToolParams.js"));
    ({ default: AbortContext } = await import("../../../src/util/misc/AbortContext.js"));
    ({ default: Util } = await import("../../../src/util/Util.js"));
    ({ default: AIError } = await import("../../../src/errors/AIError.js"));

    runtime.client.aiManager.maxToolOutput = 200;
    searchSpy = vi.spyOn(runtime.client.aiManager.webSearcher, "search").mockResolvedValue({ query: "q", results: [] });
    searchImagesSpy = vi
        .spyOn(runtime.client.aiManager.webSearcher, "searchImages")
        .mockResolvedValue({ query: "q", results: [], images: ["https://example.com/a.png"] });
    errorSpy = vi.spyOn(runtime.client.logger, "error");
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
}, 30000);

describe("AITool", () => {
    test("find_users counts distinct identities before the AI limit and qualifies incomplete results", async () => {
        const tool = new FindUsersTool();
        const session = createSession();
        const guild = { id: "shared", members: { cache: new Map() } };
        runtime.client.client.guilds.cache.set(guild.id, guild);

        for (const id of ["1", "2"]) {
            const user = { id, username: "user" + id, globalName: "Alex", bot: false };
            guild.members.cache.set(id, { id, guild, user, displayName: "Alex", nickname: null });
        }

        const args = { query: "@Alex", limit: 1 };
        const ambiguous = await tool.execute(args, session);
        expect(ambiguous.matches).toHaveLength(1);
        expect(ambiguous.note).toContain("Several exact");
        guild.members.cache.delete("1");
        expect((await tool.execute(args, session)).note).toContain("Stop retrieval");
        expect((await tool.execute({ query: "Ale" }, session)).note).toContain("Partial");
        expect((await tool.execute({ query: "zzz" }, session)).note).toContain("No users");
        runtime.client.searchGuildMembers = vi.fn().mockRejectedValue({ code: "ETIMEDOUT" });
        expect((await tool.execute(args, session)).note).toContain("incomplete");
    });

    test("validates required metadata and methods on construction", () => {
        expect(() => new AITool()).toThrow("Tool must have info");

        class MissingName extends createToolClass() {
            static info = { name: "", emoji: "🧪", phase: AIPhases.thinking, description: "Desc" };
        }
        expect(() => new MissingName()).toThrow("Tool must have a name");

        class MissingDesc extends createToolClass() {
            static info = { name: "ok", emoji: "🧪", phase: AIPhases.thinking, description: "" };
        }
        expect(() => new MissingDesc()).toThrow("Tool must have a description");

        class MissingEmoji extends createToolClass() {
            static info = { name: "ok", emoji: "", phase: AIPhases.thinking, description: "Desc" };
        }
        expect(() => new MissingEmoji()).toThrow("Tool must have an emoji");

        class InvalidPhase extends createToolClass() {
            static info = { name: "ok", emoji: "🧪", phase: "bogus", description: "Desc" };
        }
        expect(() => new InvalidPhase()).toThrow("Tool must have a valid phase");

        class MissingExecute extends AITool {
            static info = { name: "ok", emoji: "🧪", phase: AIPhases.thinking, description: "Desc" };
            getStatus() {
                return "ok";
            }
        }
        expect(() => new MissingExecute()).toThrow("execute function");

        class MissingStatus extends AITool {
            static info = { name: "ok", emoji: "🧪", phase: AIPhases.thinking, description: "Desc" };
            execute() {
                return {};
            }
        }
        expect(() => new MissingStatus()).toThrow("getStatus function");
    });

    test("formats declarations, validates arguments, and normalizes limits", () => {
        const ToolNoParams = createToolClass();
        const noParams = new ToolNoParams();
        expect(noParams.declaration).toEqual({ name: "sample_tool", description: "Sample tool." });

        const ToolWithParams = createToolClass({
            info: { parameters: ToolParams.object({ query: ToolParams.string("Query") }, ["query"]) }
        });
        const withParams = new ToolWithParams();
        expect(withParams.declaration).toHaveProperty("parameters");

        expect(withParams.requireString({ query: "  blast furnace  " }, "query")).toBe("blast furnace");
        expect(() => withParams.requireString({ query: "   " }, "query")).toThrow("query is required");

        expect(withParams.getLimit({})).toBe(5);
        expect(withParams.getLimit({ limit: null })).toBe(5);
        expect(withParams.getLimit({ limit: "bad" })).toBe(5);
        expect(withParams.getLimit({ limit: 2.9 })).toBe(2);
        expect(withParams.getLimit({ limit: 0 })).toBe(1);
        expect(withParams.getLimit({ limit: 99 })).toBe(8);

        const longText = "line1\nline2 " + "x".repeat(AITool.maxStatusArgLength);
        const formatted = withParams.formatArg(longText);
        expect(formatted).not.toContain("\n");
        expect(formatted.endsWith("...")).toBe(true);
        expect(formatted.length).toBe(AITool.maxStatusArgLength + 3);
    });

    test("handles load, availability gating, error isolation, and output truncation", async () => {
        class GatedTool extends createToolClass() {
            static quick = false;
            load(flag) {
                if (flag === false) {
                    return false;
                }
            }
            isAvailable(session) {
                return session.allowChild !== false;
            }
            execute(args) {
                if (args.failExpected) {
                    throw new AIError("Expected failure");
                } else if (args.failUnexpected) {
                    throw new TypeError("Bug in tool");
                }
                return args.out;
            }
        }

        const tool = new GatedTool();
        const research = createSession();
        const quick = createSession({ effort: AIEfforts.quick });

        expect(tool.isAvailable(research)).toBe(true);
        expect(tool.isAvailable(quick)).toBe(false);
        expect(tool.isAvailable(createSession({ allowChild: false }))).toBe(false);

        expect(await tool.load(false)).toBe(false);
        expect(tool.enabled).toBe(false);
        expect(tool.isAvailable(research)).toBe(false);
        expect(await tool.load(true)).toBe(false);

        const fresh = new GatedTool();
        await expect(fresh.execute({ failExpected: true }, research)).resolves.toEqual({ error: "Expected failure" });
        expect(errorSpy).not.toHaveBeenCalled();

        await expect(fresh.execute({ failUnexpected: true }, research)).resolves.toEqual({ error: "Bug in tool" });
        expect(errorSpy).toHaveBeenCalledOnce();

        const huge = await fresh.execute({ out: { results: ["x".repeat(300)] } }, research);
        expect(huge.truncated).toBe(true);
        expect(huge.found).toBe(true);
        expect(huge.partial.length).toBeLessThanOrEqual(200);
    });

    test("evaluates findings according to each owning tool's result shape", async () => {
        expect(AITool.hasBaseFindings({ table: "..." })).toBe(true);
        expect(AITool.hasBaseFindings({ error: "boom" })).toBe(false);
        expect(AITool.hasBaseFindings({ found: false })).toBe(false);
        expect(AITool.hasBaseFindings(null)).toBe(false);

        expect(new OverclockTool().hasFindings({ table: "..." })).toBe(true);
        expect(new SearchWebTool().hasFindings({ query: "x", results: [{ title: "X" }] })).toBe(true);
        expect(new SearchWebTool().hasFindings({ query: "x", results: [] })).toBe(false);
        expect(new SearchWebTool().hasFindings({ truncated: true, found: true, partial: "{}" })).toBe(true);
        expect(new SearchWebTool().hasFindings({ truncated: true, found: false, partial: "{}" })).toBe(false);

        expect(
            new SearchImagesTool().hasFindings({
                query: "pure",
                results: [],
                images: ["https://cdn.example.com/a.webp"]
            })
        ).toBe(true);
        expect(new SearchImagesTool().hasFindings({ query: "empty", results: [], images: [] })).toBe(false);

        expect(new SearchGameDocsTool().hasFindings({ query: "ebf", sections: [] })).toBe(false);
        expect(new SearchGameDocsTool().hasFindings({ query: "ebf", sections: [{ title: "EBF" }] })).toBe(true);

        expect(new SearchQuestsTool().hasFindings({ query: "steel", quests: [] })).toBe(false);
        expect(new SearchRecipesTool().hasFindings({ recipes: [], uses: [] })).toBe(false);
        expect(new SearchRecipesTool().hasFindings({ recipes: [{ role: "make" }], uses: [] })).toBe(true);
        expect(new SearchRecipesTool().hasFindings({ query: "x", found: false, suggestions: ["y"] })).toBe(false);
        expect(new SearchTagsTool().hasFindings({ query: "x", tags: [] })).toBe(false);
        expect(new FindUsersTool().hasFindings({ matches: [], note: "No users matched." })).toBe(false);
        expect(new SearchMessagesTool().hasFindings({ totalResults: 0, count: 0, messages: [] })).toBe(false);

        const readQuest = new ReadQuestTool();
        expect(readQuest.hasFindings({ quests: [{ id: "1", error: "No quest with this ID." }] })).toBe(false);
        expect(
            readQuest.hasFindings({
                quests: [
                    { id: "1", error: "missing" },
                    { id: "2", title: "Valid" }
                ]
            })
        ).toBe(true);
        expect(readQuest.hasFindings({ truncated: true, found: true, partial: "{}" })).toBe(true);

        const searchRecipes = new SearchRecipesTool();
        const modpack = new Modpack("test", { title: "Test Pack" });
        vi.spyOn(modpack.sources, "get").mockImplementation(type =>
            type === SearchRecipesTool.sourceType ? {} : null
        );
        const session = createSession({
            modpack,
            getPendingTools: () => [],
            runToolCalls: vi
                .fn()
                .mockResolvedValue([{ repeated: true, result: { recipes: [{ role: "make" }] } }, { recipes: [] }])
        });
        const lookup = await searchRecipes.preLookup([{ query: "steel" }, { query: "missing" }], session);
        expect(lookup.note).toContain(SearchRecipesTool.preLookupNote);
        expect(lookup.note).toContain('"missing"');
        expect(AICallLedger.unwrap({ repeated: true, result: { recipes: [] } })).toEqual({ recipes: [] });
    });

    test("extracts owning sources without leaking nested payload urls and retains them across truncation", async () => {
        expect(
            new HttpRequestTool().getSources({
                source: "https://api.example.test/v1/item",
                status: 200,
                body: { url: "https://untrusted.example.test/payload" }
            })
        ).toEqual(["https://api.example.test/v1/item"]);

        expect(
            new SearchImagesTool().getSources({
                query: "diagram",
                results: [{ title: "Guide", url: "https://example.test/guide" }],
                images: ["https://cdn.example.com/pic.png"]
            })
        ).toEqual(["https://example.test/guide"]);

        expect(
            new ReadQuestTool().getSources({
                quests: [
                    { id: "1", error: "No quest with this ID." },
                    { id: "2", source: 'Quest "Two"' }
                ]
            })
        ).toEqual(['Quest "Two"']);
        expect(new ReadQuestTool().getSources({ quests: [{ id: "1", source: "Ignored", error: "missing" }] })).toEqual(
            []
        );

        class TruncatableSourceTool extends createToolClass() {
            execute(args) {
                return args.out;
            }
        }

        const tool = new TruncatableSourceTool();
        const truncated = await tool.execute(
            { out: { source: "https://example.test/huge", body: "x".repeat(300) } },
            createSession()
        );
        expect(truncated.truncated).toBe(true);
        expect(truncated.sources).toEqual(["https://example.test/huge"]);
        expect(tool.getSources(truncated)).toEqual(["https://example.test/huge"]);
    });
});

describe("AIToolRegistry", () => {
    test("filters declarations, sorts pre-lookup tools, and handles unknown execution cleanly", async () => {
        const registry = new AIToolRegistry();
        expect(registry.getRegisteredNames()).toContain("search_images");

        await registry.load(runtime.client.aiManager);

        expect(registry.hasFindings("search_web", { results: [] })).toBe(false);
        expect(registry.hasFindings("search_images", { results: [], images: ["https://cdn.example.com/a.webp"] })).toBe(
            true
        );
        expect(registry.hasFindings("does_not_exist", { error: 'Unknown tool "does_not_exist".' })).toBe(false);
        expect(registry.getSources("search_web", { results: [{ title: "X", url: "https://example.test/x" }] })).toEqual(
            ["https://example.test/x"]
        );
        expect(registry.getSources("does_not_exist", { source: "https://ignored.test" })).toEqual([]);

        const session = createSession({
            effort: AIEfforts.research,
            modpack: null,
            toolPolicy: new AIToolPolicy(AIToolScopes.auto, [], ["search_images"])
        });

        expect(registry.get("search_images", session)).toBeNull();
        expect(registry.getNames(session)).not.toContain("search_images");

        const preLookups = registry.getPreLookupTools(session).map(tool => tool.name);
        expect(preLookups).toContain("search_web");
        expect(preLookups).not.toContain("search_images");

        expect(registry.createStep("does_not_exist", {}, session)).toMatchObject({
            phase: AIPhases.thinking,
            emoji: AIToolRegistry.unknownToolEmoji
        });
        await expect(registry.execute("does_not_exist", {}, session)).resolves.toEqual({
            error: 'Unknown tool "does_not_exist".'
        });
        await expect(registry.execute("search_images", { query: "cat" }, session)).resolves.toEqual({
            error: 'Unknown tool "search_images".'
        });
    });
});

describe("WebSearchBase hierarchy", () => {
    test("shares parameter validation, status formatting, and delegates to search vs searchImages", async () => {
        const searchWeb = new SearchWebTool();
        const searchImages = new SearchImagesTool();
        const session = createSession();

        expect(searchWeb instanceof WebSearchBase).toBe(true);
        expect(searchImages instanceof WebSearchBase).toBe(true);

        expect(searchWeb.getStatus({ query: "node\njs" })).toBe('Searching the web for "node js"');
        expect(searchImages.getStatus({ query: "ebf" })).toBe('Searching for images of "ebf"');

        await expect(searchWeb.execute({ query: "  " }, session)).resolves.toEqual({ error: "query is required" });
        await expect(searchImages.execute({ query: "" }, session)).resolves.toEqual({ error: "query is required" });

        const webOut = await searchWeb.execute({ query: "gregtech", limit: 99 }, session);
        expect(searchSpy).toHaveBeenCalledWith("gregtech", WebSearchBase.maxLimit, undefined);
        expect(Util.empty(webOut.images)).toBe(true);

        const imgOut = await searchImages.execute({ query: "gregtech", limit: 0 }, session);
        expect(searchImagesSpy).toHaveBeenCalledWith("gregtech", 1, undefined);
        expect(imgOut.images).toEqual(["https://example.com/a.png"]);

        const lookup = await searchWeb.preLookup("Ada Lovelace", session);
        expect(session.runToolCalls).toHaveBeenCalledWith([{ name: "search_web", args: { query: "Ada Lovelace" } }]);
        expect(lookup).toEqual({ web: { results: [] } });
        expect(typeof searchImages.preLookup).toBe("undefined");

        vi.spyOn(runtime.client.aiManager.webSearcher, "imageAvailable", "get").mockReturnValue(false);
        expect(await searchImages.load(runtime.client.aiManager)).toBe(false);
        expect(searchImages.enabled).toBe(false);
        expect(searchImages.isAvailable(session)).toBe(false);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("web image search backend"));
    });

    test("propagates timeout and stepSignal automatically via AbortContext for execute and preLookup", async () => {
        class MissingPreLookup extends createToolClass() {
            static lookupSpec = { order: 1 };
        }
        expect(() => new MissingPreLookup()).toThrow("Lookup tool must have a preLookup function");

        const runSpy = vi.fn(),
            lookupSpy = vi.fn();

        class AbortableTool extends createToolClass() {
            execute(args) {
                return runSpy(args.extra, AbortContext.get());
            }

            preLookup(value) {
                return lookupSpy(value, AbortContext.get());
            }
        }

        const tool = new AbortableTool(),
            controller = new AbortController(),
            session = createSession({ stepController: controller });

        runSpy.mockReturnValue(new Promise(() => {}));
        const pendingRun = tool.execute({ extra: 1 }, session);
        expect(runSpy).toHaveBeenCalledWith(1, { timeout: 5000, signal: controller.signal });

        controller.abort();
        await expect(pendingRun).resolves.toEqual({ error: AITool.abortedMessage });
        expect(errorSpy).not.toHaveBeenCalled();

        runSpy.mockClear();
        await expect(tool.execute({ extra: 2 }, session)).resolves.toEqual({ error: AITool.abortedMessage });
        expect(runSpy).not.toHaveBeenCalled();

        await expect(tool.preLookup("iron", session)).resolves.toBeNull();
        expect(lookupSpy).not.toHaveBeenCalled();

        const liveController = new AbortController(),
            liveSession = createSession({ stepController: liveController });

        lookupSpy.mockImplementation(
            () =>
                new Promise((_, reject) => {
                    setTimeout(() => reject(new Error("late failure")), 10);
                })
        );

        const pendingLate = tool.preLookup("copper", liveSession);
        liveController.abort();
        await expect(pendingLate).resolves.toBeNull();
    });
});
