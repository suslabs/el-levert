import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime, StealthBrowser, PageReader, TavilySearch, WebSearcher, AIError;

beforeAll(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    StealthBrowser = (await import("../../../src/ai/browser/StealthBrowser.js")).default;
    PageReader = (await import("../../../src/ai/search/PageReader.js")).default;
    TavilySearch = (await import("../../../src/ai/search/TavilySearch.js")).default;
    WebSearcher = (await import("../../../src/ai/search/WebSearcher.js")).default;
    AIError = (await import("../../../src/errors/AIError.js")).default;
});

afterEach(() => {
    vi.restoreAllMocks();
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

function createHttp(replies) {
    return { request: () => Promise.resolve(replies.shift()) };
}

function createReader(impl) {
    const reader = new PageReader(createHttp([]), null),
        spy = vi.spyOn(reader, "read");

    if (impl != null) {
        spy.mockImplementation(impl);
    }

    return { reader, spy };
}

function createBrowser(impl) {
    const browser = new StealthBrowser(true),
        spy = vi.spyOn(browser, "withPage");

    if (impl != null) {
        spy.mockImplementation(impl);
    }

    return { browser, spy };
}

describe("WebSearcher", () => {
    test("uses Keenable before the configured Tavily backup", async () => {
        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({ status: 429 })
                .mockResolvedValueOnce({
                    status: 200,
                    data: { results: [{ title: "Page", url: "https://example.com/", content: "Tavily snippet" }] }
                })
        };
        const { reader } = createReader(() => Promise.resolve({ text: "Page text" }));
        const searcher = new WebSearcher(http, null, reader, { keenable: ["test-keen"], tavily: ["test-tavily"] });

        await expect(searcher.search("test", 4, { timeout: 1000 })).resolves.toMatchObject({
            results: [{ title: "Page", snippet: "Tavily snippet", content: "Page text" }]
        });
        expect(http.request).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                url: "https://api.keenable.ai/v1/search",
                headers: { "x-api-key": "test-keen" },
                data: expect.objectContaining({ query: "test", max_results: 4 })
            })
        );
        expect(http.request).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                url: "https://api.tavily.com/search",
                headers: { authorization: "Bearer test-tavily" }
            })
        );
    });

    test("reads the top three search results and preserves the remaining snippets", async () => {
        const html = [1, 2, 3, 4]
            .map(
                i =>
                    `<div class="result results_links"><a class="result__a" href="https://example.com/${i}">Page ${i}</a><a class="result__snippet">Snippet</a></div>`
            )
            .join("");
        const { reader } = createReader(url => Promise.resolve({ text: `Content ${url}` }));
        const searcher = new WebSearcher(createHttp([{ status: 200, data: html }]), null, reader);
        const result = await searcher.search("test", 4, { timeout: 1000 });
        expect(result.results).toHaveLength(4);
        expect(result.results[0].content).toBe("Content https://example.com/1");
        expect(result.results[2].content).toBe("Content https://example.com/3");
        expect(result.results[3].content).toBeUndefined();
    });

    test("takes search results from Chromium before trying the HTTP backend", async () => {
        const page = {
            goto: vi.fn(),
            waitForSelector: vi.fn(),
            $$eval: (selector, read) =>
                read([
                    {
                        querySelector: selector =>
                            selector.startsWith("a")
                                ? { innerText: "Example", href: "https://example.com/" }
                                : { innerText: "A result" }
                    }
                ])
        };
        const { browser } = createBrowser(callback => callback(page));
        const { reader } = createReader(() => Promise.resolve({ text: "Example page text" }));
        const http = { request: vi.fn() };
        const searcher = new WebSearcher(http, browser, reader);

        await expect(searcher.search("test query", 5, { timeout: 1000 })).resolves.toMatchObject({
            results: [
                { title: "Example", url: "https://example.com/", snippet: "A result", content: "Example page text" }
            ]
        });
        expect(page.goto).toHaveBeenCalledWith(expect.stringContaining("q=test+query"), expect.anything());
        expect(http.request).not.toHaveBeenCalled();
    });

    test("falls back to DuckDuckGo when the browser fails", async () => {
        const { browser } = createBrowser(() => Promise.reject(new AIError("Browser failed")));
        const html =
            '<div class="result results_links"><a class="result__a" href="https://example.com">Example</a><a class="result__snippet">Snippet</a></div>';
        const { reader } = createReader(() => Promise.reject(new AIError("Page failed")));
        const searcher = new WebSearcher(createHttp([{ status: 200, data: html }]), browser, reader);
        const result = await searcher.search("test", 5, { timeout: 1000 });
        expect(result.results[0]).toMatchObject({ title: "Example", readError: "Page failed" });
    });

    test("reports a DuckDuckGo bot check and skips cooled-down backends until cooldown resets", async () => {
        const searcher = new WebSearcher(createHttp([{ status: 202, data: "" }]), null, null);
        await expect(searcher.search("test", 5, { timeout: 1000 })).rejects.toThrow("bot check");
        await expect(searcher.search("test", 5, { timeout: 1000 })).rejects.toThrow(
            "temporarily blocked or rate-limited"
        );
        searcher.destroy();
    });

    test("logs missing-key startup errors when keyed search backends are unconfigured and skips logging when keys exist", () => {
        const errorSpy = vi.spyOn(runtime.client.logger, "error");

        const withoutKeys = new WebSearcher(createHttp([]), null, null);
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("keenableKey"));
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("tavilyKey"));
        withoutKeys.destroy();

        errorSpy.mockClear();

        const withKeys = new WebSearcher(createHttp([]), null, null, {
            keenable: ["keen-key"],
            tavily: ["tavily-key"]
        });
        expect(errorSpy).not.toHaveBeenCalled();
        withKeys.destroy();
    });

    test("moves to the next backend on empty results, AbortError, and cooled-down failures", async () => {
        const abortErr = new Error("aborted");
        abortErr.name = "AbortError";

        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({ status: 200, data: { results: [] } })
                .mockRejectedValueOnce(abortErr)
                .mockResolvedValueOnce({
                    status: 200,
                    data: '<div class="result results_links"><a class="result__a" href="/relative">Skip</a><a class="result__snippet">Bad</a></div><div class="result results_links"><a class="result__a" href="https://example.org/ok">Valid</a><a class="result__snippet">Snippet</a></div>'
                })
        };
        const { reader } = createReader(() => Promise.resolve({ text: "Fallback text" }));
        const searcher = new WebSearcher(http, null, reader, {
            keenable: ["keen-key"],
            tavily: ["tavily-key"]
        });

        await expect(searcher.search("test", 5, { timeout: 1000 })).resolves.toMatchObject({
            results: [{ title: "Valid", url: "https://example.org/ok", snippet: "Snippet", content: "Fallback text" }]
        });
        searcher.destroy();
    });

    test("collects unique images from Tavily searchImages and read web pages, while plain search omits images", async () => {
        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({
                    status: 200,
                    data: {
                        results: [{ title: "EBF", url: "https://example.com/ebf", content: "Guide" }],
                        images: [{ url: "https://example.com/top.png" }, "https://example.com/shared.png"]
                    }
                })
                .mockResolvedValueOnce({
                    status: 200,
                    data: {
                        results: [{ title: "EBF", url: "https://example.com/ebf", content: "Guide" }],
                        images: [{ url: "https://example.com/ignored.png" }]
                    }
                })
        };
        const { reader } = createReader(() =>
            Promise.resolve({
                title: "EBF",
                text: "Guide body",
                images: ["https://example.com/shared.png", "https://example.com/page.jpg"]
            })
        );
        const searcher = new WebSearcher(http, null, reader, { tavily: ["tavily-key"] });

        expect(searcher.imageAvailable).toBe(true);

        const imageResult = await searcher.searchImages("ebf diagram", 3, { timeout: 1000 });
        expect(imageResult).toMatchObject({
            query: "ebf diagram",
            images: ["https://example.com/top.png", "https://example.com/shared.png", "https://example.com/page.jpg"],
            results: [{ title: "EBF", url: "https://example.com/ebf", snippet: "Guide" }]
        });
        expect(imageResult.results[0].content).toBeUndefined();
        expect(imageResult.results[0].images).toBeUndefined();

        expect(http.request).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                data: expect.objectContaining({ include_images: true })
            })
        );

        const textResult = await searcher.search("ebf guide", 3, { timeout: 1000 });
        expect(textResult.images).toBeUndefined();
        expect(textResult.results[0].images).toBeUndefined();
        expect(http.request).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                data: expect.objectContaining({ include_images: false })
            })
        );
        searcher.destroy();
    });

    test("disables image search when only non-image backends are configured and shares cooldowns", async () => {
        const keenableOnly = new WebSearcher(createHttp([]), null, null, { keenable: ["keen-key"] });
        expect(keenableOnly.available).toBe(true);
        expect(keenableOnly.imageAvailable).toBe(false);
        await expect(keenableOnly.searchImages("reactor", 3, { timeout: 1000 })).rejects.toThrow(
            "no image search backend"
        );
        keenableOnly.destroy();

        const http = {
            request: vi
                .fn()
                .mockResolvedValueOnce({ status: 429 })
                .mockResolvedValueOnce({
                    status: 200,
                    data: { results: [{ title: "Keen", url: "https://example.com", snippet: "Text" }] }
                })
        };
        const both = new WebSearcher(http, null, null, { keenable: ["keen-key"], tavily: ["tavily-key"] });

        await expect(both.searchImages("reactor", 3, { timeout: 1000 })).rejects.toThrow("HTTP 429");
        await expect(both.search("reactor", 3, { timeout: 1000 })).resolves.toMatchObject({
            results: [{ title: "Keen", snippet: "Text" }]
        });
        expect(http.request).toHaveBeenCalledTimes(2);
        both.destroy();
    });

    test("filters/trims image URLs, handles image-only hits, caps maxImages, and survives page read errors", async () => {
        const tavilyImages = [
            " https://cdn.example.com/1.png ",
            { url: "https://cdn.example.com/1.png" },
            { url: "ftp://invalid.example.com/bad.png" },
            "not-a-url",
            ...Array.from({ length: 14 }, (_, i) => `https://cdn.example.com/pic-${i}.jpg`)
        ];
        const http = createHttp([
            {
                status: 200,
                data: {
                    results: [
                        { title: "Good", url: " https://example.com/ok ", content: "x".repeat(450) },
                        { title: "Blocked", url: "https://example.com/blocked", content: "Snippet" }
                    ],
                    images: tavilyImages
                }
            },
            {
                status: 200,
                data: {
                    results: [{ title: "Ignored", url: "javascript:alert(1)", content: "Bad" }],
                    images: ["https://cdn.example.com/only-image.webp"]
                }
            }
        ]);

        const { reader, spy: readSpy } = createReader();
        readSpy
            .mockResolvedValueOnce({ title: "Good", text: "Body", images: ["https://cdn.example.com/extra.png"] })
            .mockRejectedValueOnce(new AIError("HTTP 403", 403));

        const searcher = new WebSearcher(http, null, reader, { keenable: ["keen"], tavily: ["tavily"] });

        const capped = await searcher.searchImages("diagrams", 3, { timeout: 1000 });
        expect(capped.results).toHaveLength(2);
        expect(capped.results[0]).toEqual({
            title: "Good",
            url: "https://example.com/ok",
            snippet: `${"x".repeat(TavilySearch.maxSnippetLength)}...`
        });
        expect(capped.images).toHaveLength(WebSearcher.maxImages);
        expect(capped.images[0]).toBe("https://cdn.example.com/1.png");
        expect(capped.images).not.toContain("ftp://invalid.example.com/bad.png");

        const imageOnly = await searcher.searchImages("pure image", 3, { timeout: 1000 });
        expect(imageOnly).toEqual({
            query: "pure image",
            results: [],
            images: ["https://cdn.example.com/only-image.webp"]
        });

        searcher.backends = [];
        expect(searcher.imageAvailable).toBe(false);
        await expect(searcher.searchImages("pure image", 3, { timeout: 1000 })).rejects.toThrow(
            "no image search backend"
        );
        searcher.destroy();
    });

    test("stops immediately on abort signal without falling back or cooling down backends", async () => {
        const controller = new AbortController();
        const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
        const request = vi.fn().mockImplementation(config => {
            expect(config.signal).toBe(controller.signal);
            controller.abort();
            return Promise.reject(abortErr);
        });
        const { reader, spy: readSpy } = createReader();
        const searcher = new WebSearcher({ request }, null, reader, { keenable: ["keen"], tavily: ["tavily"] });

        await expect(searcher.search("slow query", 3, { timeout: 1000, signal: controller.signal })).rejects.toThrow(
            "aborted"
        );
        expect(request).toHaveBeenCalledOnce();
        expect(readSpy).not.toHaveBeenCalled();
        expect(searcher.quotas.getActive("keenable:0")).toBeNull();
        searcher.destroy();
    });
});
