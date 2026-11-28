import { describe, expect, test } from "vitest";

import AIConversation from "../../../src/structures/ai/AIConversation.js";

describe("AIConversation", () => {
    test("preserves rootRequest, derives expert state, and branches turns immutably", () => {
        const msg = { id: "msg-1" },
            replyMsg = { id: "reply-0" };

        const base = new AIConversation({ rootRequest: { msg, replyMsg } });
        expect(base.expert).toBe(false);
        expect(base.turns).toEqual([]);

        const first = base.addTurn("Question 1", { answer: "Full un-truncated answer", expert: false });
        expect(base.turns).toEqual([]);
        expect(first.rootRequest).toEqual({ msg, replyMsg });
        expect(first.expert).toBe(false);
        expect(first.turns).toEqual([
            { role: "user", text: "Question 1" },
            { role: "model", text: "Full un-truncated answer", expert: false }
        ]);

        const branch = first.addTurn("Follow-up", { answer: "Expert reply", expert: true });
        expect(first.expert).toBe(false);
        expect(branch.expert).toBe(true);
        expect(branch.rootRequest).toEqual({ msg, replyMsg });
        expect(branch.turns).toHaveLength(4);
    });
});
