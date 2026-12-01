import { describe, expect, test } from "vitest";

import AIConversation from "../../../src/structures/ai/AIConversation.js";

describe("AIConversation", () => {
    test("preserves the original quote, records each turn's attachments, and branches immutably", () => {
        const replyMsg = { id: "reply-0" };
        const attachment = { name: "setup.png", contentType: "image/png", url: "https://example.test/setup.png" };
        const msg = { id: "msg-1", attachments: new Map([["file-1", { id: "file-1", ...attachment }]]) };

        const base = new AIConversation({ replyMsg });
        expect(base.expert).toBe(false);
        expect(base.turns).toEqual([]);

        const first = base.addTurn("Question 1", { answer: "Full un-truncated answer", expert: false }, msg);
        expect(base.turns).toEqual([]);
        expect(first.replyMsg).toBe(replyMsg);
        expect(first.expert).toBe(false);
        expect(first.turns).toEqual([
            { role: "user", text: "Question 1", attachments: [attachment] },
            { role: "model", text: "Full un-truncated answer", expert: false }
        ]);

        const branch = first.addTurn("Follow-up", { answer: "Expert reply", expert: true }, null);
        expect(first.expert).toBe(false);
        expect(branch.expert).toBe(true);
        expect(branch.replyMsg).toBe(replyMsg);
        expect(branch.turns).toHaveLength(4);
        expect(branch.turns.at(-2)).toEqual({ role: "user", text: "Follow-up", attachments: [] });
    });
});
