import { describe, expect, test } from "vitest";

import AIAnswerParser from "../../src/ai/AIAnswerParser.js";
import AISourceLedger from "../../src/structures/ai/AISourceLedger.js";

function ledger(sources) {
    const store = new AISourceLedger();
    store.record(sources);
    return store;
}

describe("AIAnswerParser", () => {
    test("splits the answer from its follow-ups and verified sources", () => {
        const text = [
            "Use the **EBF**.",
            "[[EXTRAS]]",
            "Follow-ups:",
            "- what coils does it need",
            "- What coils does it need",
            "Sources:",
            "- tag:steel",
            "- https://invented.test"
        ].join("\n");

        const { followUps, ...result } = AIAnswerParser.parse(text, ledger(["tag:steel"]));

        expect(result).toEqual({
            answer: "Use the **EBF**.",
            sources: ["tag:steel"]
        });
        expect(followUps.map(item => [item.question, item.label.render(false)])).toEqual([
            ["What coils does it need?", "What coils does it need?"]
        ]);
    });

    test("only treats the last marker as the block", () => {
        const text = "Write `[[EXTRAS]]` in a tag.\n[[EXTRAS]]\nFollow-ups:\n- What next?\nSources:";

        const { followUps, ...result } = AIAnswerParser.parse(text, ledger([]));

        expect(result).toEqual({
            answer: "Write `[[EXTRAS]]` in a tag.",
            sources: []
        });
        expect(followUps.map(item => item.question)).toEqual(["What next?"]);
    });

    test("handles answers without the block", () => {
        expect(AIAnswerParser.parse("Just text.", ledger([]))).toEqual({
            answer: "Just text.",
            followUps: [],
            sources: []
        });
    });

    test("hides the block and a partly streamed marker from the preview", () => {
        expect(AIAnswerParser.getPreview("Answer.\n[[EXTRAS]]\nFollow-ups:")).toBe("Answer.\n");
        expect(AIAnswerParser.getPreview("Answer.\n[[EXT")).toBe("Answer.\n");
        expect(AIAnswerParser.getPreview("Answer [x]")).toBe("Answer [x]");
    });
});
