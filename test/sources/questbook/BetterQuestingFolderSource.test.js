import { describe, expect, test, vi } from "vitest";

import BetterQuestingFolderSource from "../../../src/sources/questbook/BetterQuestingFolderSource.js";

import AbortContext from "../../../src/util/misc/AbortContext.js";

describe("BetterQuestingFolderSource", () => {
    test("links AbortContext cancellation into the parallel fetch controller", async () => {
        const source = new BetterQuestingFolderSource({
                repo: "owner/repo",
                branch: "main",
                folder: "config/betterquesting",
                lang: "en_US.lang",
                apiBase: "https://api.example.com",
                rawBase: "https://raw.example.com"
            }),
            controller = new AbortController(),
            seenSignals = [];

        const http = {
            request: vi.fn(config => {
                if (config.url.includes("/git/trees/")) {
                    return Promise.resolve({
                        data: {
                            truncated: false,
                            tree: [
                                { type: "blob", path: "config/betterquesting/QuestLines/main.json" },
                                { type: "blob", path: "config/betterquesting/Quests/q1.json" }
                            ]
                        }
                    });
                }

                seenSignals.push(config.signal);

                return new Promise((_, reject) => {
                    config.signal.addEventListener("abort", () => reject(config.signal.reason), { once: true });
                });
            })
        };

        const reason = new DOMException("cancelled", "AbortError"),
            pending = AbortContext.run({ signal: controller.signal }, () => source.fetch(http, 5000));

        await vi.waitFor(() => expect(seenSignals).toHaveLength(3));
        controller.abort(reason);

        await expect(pending).rejects.toBe(reason);
        expect(seenSignals.every(signal => signal.aborted && signal.reason === reason)).toBe(true);
    });
});
