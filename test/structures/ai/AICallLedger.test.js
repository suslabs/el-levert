import { describe, expect, test, vi } from "vitest";

import AIToolRegistry from "../../../src/ai/AIToolRegistry.js";
import AICallLedger from "../../../src/structures/ai/AICallLedger.js";

function createTools(overrides = {}) {
    const tools = new AIToolRegistry();

    vi.spyOn(tools, "getMaxCalls").mockReturnValue(Infinity);

    if (typeof overrides.hasFindings === "function") {
        vi.spyOn(tools, "hasFindings").mockImplementation(overrides.hasFindings);
    }

    return tools;
}

describe("AICallLedger", () => {
    test("reuses search results across whitespace, case, and argument order", async () => {
        const ledger = new AICallLedger(createTools({ hasFindings: () => true }));
        const result = { results: [{ title: "Steel Age" }] };
        const execute = vi.fn().mockResolvedValue(result);

        await ledger.run({ name: "search_quests", args: { query: "Steel Age", expert: false } }, execute);
        const repeated = await ledger.run(
            { name: "search_quests", args: { expert: false, query: " steel   age " } },
            execute
        );

        expect(repeated).toMatchObject({ repeated: true, result });
        expect(AICallLedger.unwrap(repeated)).toBe(result);
        expect(AICallLedger.unwrap(result)).toBe(result);
        expect(execute).toHaveBeenCalledOnce();
    });

    test("tracks found and foundNothing via tool registry findings checks", async () => {
        const ledger = new AICallLedger(createTools());

        expect(ledger.foundNothing).toBe(false);

        await ledger.run({ name: "search_web", args: { query: "empty" } }, () => Promise.resolve({ results: [] }));
        expect(ledger.found).toBe(false);
        expect(ledger.foundNothing).toBe(true);

        await ledger.run({ name: "search_web", args: { query: "hit" } }, () => Promise.resolve({ results: [1] }));
        expect(ledger.found).toBe(true);
        expect(ledger.foundNothing).toBe(false);
    });

    test("runs distinct calls for case-sensitive scripts, paths, and attachment contents", async () => {
        const ledger = new AICallLedger(createTools({ hasFindings: () => true }));
        const execute = vi.fn().mockResolvedValue({ ok: true });

        const pairs = [
            [
                { name: "execute_javascript", args: { code: '"A"' } },
                { name: "execute_javascript", args: { code: '"a"' } }
            ],
            [
                { name: "fetch_web_page", args: { url: "https://example.test/A" } },
                { name: "fetch_web_page", args: { url: "https://example.test/a" } }
            ],
            [
                { name: "attach_file", args: { name: "answer.md", content: "Upper" } },
                { name: "attach_file", args: { name: "answer.md", content: "upper" } }
            ]
        ];

        for (const [first, second] of pairs) {
            await ledger.run(first, execute);
            await expect(ledger.run(second, execute)).resolves.toEqual({ ok: true });
        }

        expect(execute).toHaveBeenCalledTimes(pairs.length * 2);
    });
});
