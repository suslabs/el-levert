import { Buffer } from "node:buffer";

import { describe, expect, test } from "vitest";

import AIReplyHistory from "../../../src/structures/ai/AIReplyHistory.js";

import Util from "../../../src/util/Util.js";

const makeData = (answer, extra = {}) => ({
    question: `q:${answer}`,
    followUp: extra.followUp ?? null,
    result: {
        answer,
        followUps: extra.followUps ?? [],
        sources: [],
        files: extra.files ?? [],
        images: extra.images ?? [],
        expert: false,
        models: ["m"],
        tokens: 1,
        reasoning: 0,
        elapsed: 10
    },
    conversation: { turns: [{ role: "model", text: answer }] }
});

describe("AIReplyHistory", () => {
    test("navigates back, forward, and cycles sibling branches while remembering lastChildIdx", () => {
        const history = new AIReplyHistory();
        const root = history.addRoot(makeData("root"));

        expect(history.canGoBack).toBe(false);
        expect(history.canGoForward).toBe(false);
        expect(history.getBranchInfo()).toBeNull();

        const b1 = history.addChild(root.id, makeData("b1"));
        expect(history.active.id).toBe(b1.id);
        expect(history.canGoBack).toBe(true);
        expect(history.getBranchInfo()).toBeNull();

        expect(history.goBack().id).toBe(root.id);
        const b2 = history.addChild(root.id, makeData("b2"));
        expect(history.getBranchInfo()).toEqual({ index: 2, count: 2 });

        expect(history.cycleSibling().id).toBe(b1.id);
        expect(history.getBranchInfo()).toEqual({ index: 1, count: 2 });

        expect(history.goBack().id).toBe(root.id);
        expect(history.goForward().id).toBe(b1.id);

        expect(history.goBack().id).toBe(root.id);
        expect(history.cycleSibling()).toBeNull();
        history.setActive(b2.id);
        expect(history.cycleSibling().id).toBe(b1.id);
    });

    test("evicts oldest non-active leaves beyond maxNodes without harming active ancestor path", () => {
        const history = new AIReplyHistory();
        const root = history.addRoot(makeData("root"));

        for (let i = 0; i < AIReplyHistory.maxNodes + 3; i++) {
            history.addChild(root.id, makeData(`leaf-${i}`));
            history.goBack();
        }

        expect(history.size).toBe(AIReplyHistory.maxNodes);
        expect(history.nodes.has(root.id)).toBe(true);
    });

    test("promotes root child when the active path itself exceeds maxNodes", () => {
        const history = new AIReplyHistory();
        let current = history.addRoot(makeData("n0"));
        const rootId = current.id;

        for (let i = 1; i <= AIReplyHistory.maxNodes + 2; i++) {
            current = history.addChild(current.id, makeData(`n${i}`));
        }

        expect(history.size).toBe(AIReplyHistory.maxNodes);
        expect(history.nodes.has(rootId)).toBe(false);
        expect(history.active.id).toBe(current.id);
        expect(history.nodes.get(history.rootId).parentId).toBeNull();
    });

    test("evicts oldest non-active file buffers over maxFileBytes and strips only matching attachment URLs", () => {
        const history = new AIReplyHistory();
        const big = Buffer.alloc(5 * Util.dataBytes.megabyte, 1);

        const root = history.addRoot(
            makeData("root", {
                files: [{ name: "old.png", content: big }],
                images: ["attachment://old.png", "https://external.test/keep.png"]
            })
        );

        const second = history.addChild(
            root.id,
            makeData("second", {
                files: [{ name: "active.png", content: big }],
                images: ["attachment://active.png"]
            })
        );

        // Total is 10 MiB, non-active is only 5 MiB <= 8 MiB so nothing evicted yet.
        expect(root.filesOmitted).toBe(false);

        history.addChild(
            second.id,
            makeData("third", {
                files: [{ name: "third.png", content: big }]
            })
        );

        // Non-active total is now 10 MiB > 8 MiB; oldest non-active (root) is evicted.
        expect(root.filesOmitted).toBe(true);
        expect(root.result.files).toEqual([]);
        expect(root.result.images).toEqual(["https://external.test/keep.png"]);

        expect(second.filesOmitted).toBe(false);
        expect(second.result.files).toHaveLength(1);
    });
});
