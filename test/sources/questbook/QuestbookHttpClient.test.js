import { AxiosError } from "axios";
import { describe, expect, test, vi } from "vitest";

import QuestbookHttpClient from "../../../src/sources/questbook/QuestbookHttpClient.js";

import AbortContext from "../../../src/util/misc/AbortContext.js";

describe("QuestbookHttpClient", () => {
    test("aborts retry backoff promptly via AbortContext when no explicit signal is passed", async () => {
        const err = new AxiosError("temporary error", "ECONNRESET"),
            http = { request: vi.fn().mockRejectedValue(err) },
            client = new QuestbookHttpClient(http, 5000),
            controller = new AbortController();

        const pending = AbortContext.run({ signal: controller.signal }, () => client.get("https://example.com/q"));
        await vi.waitFor(() => expect(http.request).toHaveBeenCalledOnce());

        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        expect(http.request).toHaveBeenCalledOnce();
    });
});
