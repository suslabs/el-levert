import { describe, expect, test } from "vitest";

import AISourceLedger from "../../../src/structures/ai/AISourceLedger.js";

describe("AISourceLedger", () => {
    test("records unique non-empty sources and preserves insertion order", () => {
        const ledger = new AISourceLedger();

        ledger.record(["tag:steel", "", "https://example.test/page", "tag:steel", null]);
        ledger.record("https://example.test/other");

        expect(ledger.toArray()).toEqual(["tag:steel", "https://example.test/page", "https://example.test/other"]);
        expect(ledger.has("tag:steel")).toBe(true);
        expect(ledger.has("https://not-a-source.test")).toBe(false);
    });
});
