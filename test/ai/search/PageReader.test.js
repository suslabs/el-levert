import vm from "node:vm";

import { afterEach, describe, expect, test, vi } from "vitest";

import StealthBrowser from "../../../src/ai/browser/StealthBrowser.js";
import PageReader from "../../../src/ai/search/PageReader.js";

import AIError from "../../../src/errors/AIError.js";

const url = "https://example.com/";

afterEach(() => {
    vi.restoreAllMocks();
});

function createBrowser(impl) {
    const browser = new StealthBrowser(true),
        spy = vi.spyOn(browser, "withPage");

    if (impl != null) {
        spy.mockImplementation(impl);
    }

    return { browser, spy };
}

function readerFor(contentType, data, browser, status = 200) {
    const http = { request: vi.fn().mockResolvedValue({ status, headers: { "content-type": contentType }, data }) };
    return new PageReader(http, browser);
}

describe("PageReader", () => {
    test("keeps short responses from plain text endpoints as plain text", async () => {
        const { browser, spy } = createBrowser();
        const reader = readerFor("text/plain", "Hello", browser);

        await expect(reader.read(url, { timeout: 1000 })).resolves.toEqual({ title: "", text: "Hello" });
        expect(spy).not.toHaveBeenCalled();
    });

    test("preserves readable HTML when Chromium fails to launch", async () => {
        const { browser, spy } = createBrowser(() => Promise.reject(new AIError("Chromium could not start")));
        const reader = readerFor("text/html", "<title>Notes</title><main>A short note.</main>", browser);

        await expect(reader.read(url, { timeout: 1000 })).resolves.toEqual({ title: "Notes", text: "A short note." });
        expect(spy).toHaveBeenCalledOnce();
    });

    test("reads rendered text when HTTP gets blocked", async () => {
        const rendered = { title: "Rendered", text: "This came from the rendered page." };
        const page = {
            goto: vi.fn().mockResolvedValue({ status: () => 200, url: () => url, headers: () => ({}) }),
            waitForFunction: vi
                .fn()
                .mockResolvedValue({ jsonValue: vi.fn().mockResolvedValue(rendered), dispose: vi.fn() })
        };
        const { browser } = createBrowser(callback => callback(page));
        const reader = readerFor("text/html", "Blocked", browser, 403);

        await expect(reader.read(url, { timeout: 1000 })).resolves.toEqual(rendered);
        expect(page.goto).toHaveBeenCalledWith(url, expect.objectContaining({ waitUntil: "domcontentloaded" }));
    });

    test("rejects images without opening Chromium", async () => {
        const { browser, spy } = createBrowser();
        const reader = readerFor("image/png", "", browser);

        await expect(reader.read(url, { timeout: 1000 })).rejects.toThrow("use inspect_image");
        expect(spy).not.toHaveBeenCalled();
    });

    test("extracts resolved non-tracking image URLs from HTML pages", async () => {
        const { browser, spy } = createBrowser(),
            html = [
                '<head><meta property="og:image" content="/hero.png"></head>',
                "<main><p>".concat("word ".repeat(60), "</p>"),
                '<img src="https://cdn.example.com/diagram.webp?size=lg">',
                '<img src="/icon.svg"><img src="/pixel.gif" width="1" height="1"></main>'
            ].join("");

        const reader = readerFor("text/html", html, browser);
        const page = await reader.read("https://example.com/wiki/EBF", { timeout: 1000 });

        expect(page.images).toEqual(["https://example.com/hero.png", "https://cdn.example.com/diagram.webp?size=lg"]);
        expect(spy).not.toHaveBeenCalled();
    });

    test("honors an exhausted deadline passed into browser.withPage", async () => {
        const page = { goto: vi.fn() };
        const { browser } = createBrowser(callback => callback(page, Date.now() - 10));
        const reader = readerFor("text/html", "Blocked", browser, 403);

        await expect(reader.read(url, { timeout: 1000 })).rejects.toThrow("Timed out opening the page");
        expect(page.goto).not.toHaveBeenCalled();
    });

    test("serializes HTMLUtil image filtering into an isolated Chromium evaluator without closures", () => {
        const meta = [
            { getAttribute: () => "https://cdn.example.com/og.png" },
            { getAttribute: () => "/relative.png" }
        ];
        const imgs = [
            { currentSrc: "https://cdn.example.com/photo.jpg", src: "", naturalWidth: 200, naturalHeight: 200 },
            { currentSrc: "https://cdn.example.com/icon.svg", src: "", naturalWidth: 200, naturalHeight: 200 },
            { currentSrc: "https://cdn.example.com/tiny.png", src: "", naturalWidth: 16, naturalHeight: 16 },
            { currentSrc: "javascript:alert(1)", src: "", naturalWidth: 200, naturalHeight: 200 }
        ];
        const document = {
            title: "Isolated",
            querySelector: sel =>
                sel.includes("main") ? { innerText: "Body ".repeat(50), querySelectorAll: () => imgs } : null,
            querySelectorAll: () => meta,
            body: { innerText: "", querySelectorAll: () => imgs }
        };

        const context = vm.createContext({ document, URL });
        const fn = vm.runInContext(`(${PageReader._readPage.toString()})`, context);

        expect(fn(200, 8)).toEqual({
            title: "Isolated",
            text: "Body ".repeat(50).trim(),
            images: ["https://cdn.example.com/og.png", "https://cdn.example.com/photo.jpg"]
        });
    });

    test("skips browser fallback when aborted during HTTP fetch", async () => {
        const controller = new AbortController();
        const abortErr = Object.assign(new Error("canceled"), { name: "CanceledError" });
        const http = {
            request: vi.fn().mockImplementation(config => {
                expect(config.signal).toBe(controller.signal);
                controller.abort();
                return Promise.reject(abortErr);
            })
        };
        const { browser, spy } = createBrowser();
        const reader = new PageReader(http, browser);

        await expect(reader.read(url, { timeout: 1000, signal: controller.signal })).rejects.toThrow("canceled");
        expect(spy).not.toHaveBeenCalled();
    });
});
