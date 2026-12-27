import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { mockLaunch, mockPluginUse } = vi.hoisted(() => ({
    mockLaunch: vi.fn(),
    mockPluginUse: vi.fn()
}));

vi.mock("puppeteer-extra", () => ({
    default: {
        launch: mockLaunch,
        use: mockPluginUse
    }
}));

vi.mock("puppeteer-extra-plugin-stealth", () => ({
    default: () => "stealth-plugin"
}));

import StealthBrowser from "../../../src/ai/browser/StealthBrowser.js";

import Util from "../../../src/util/Util.js";

function createFakeBrowser(delayMs = 0) {
    const page = {
        setViewport: vi.fn(),
        setRequestInterception: vi.fn(),
        on: vi.fn()
    };
    const context = {
        newPage: vi.fn().mockResolvedValue(page),
        close: vi.fn().mockResolvedValue(undefined)
    };
    const browser = {
        connected: true,
        once: vi.fn(),
        close: vi.fn(),
        createBrowserContext: vi.fn().mockResolvedValue(context)
    };

    mockLaunch.mockImplementation(() => {
        if (delayMs > 0) {
            vi.advanceTimersByTime(delayMs);
        }

        return Promise.resolve(browser);
    });

    return { browser, context, page };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10000);
    mockLaunch.mockReset();
});

afterEach(() => {
    vi.useRealTimers();
});

describe("StealthBrowser", () => {
    test("shares a normalized deadline across browser launch and withPage callback", async () => {
        const { page, context } = createFakeBrowser(400);
        const stealth = new StealthBrowser(true);

        const out = await stealth.withPage(
            (receivedPage, deadline) => {
                expect(receivedPage).toBe(page);
                expect(deadline).toBe(11500);
                expect(Util.getRemainingTime(deadline)).toBe(1100);
                return "rendered";
            },
            { timeout: 1500 }
        );

        expect(out).toBe("rendered");
        expect(mockLaunch).toHaveBeenCalledWith(expect.objectContaining({ timeout: 1500 }));
        expect(context.close).toHaveBeenCalledOnce();
        await stealth.close();
    });

    test("aborts before opening a page when browser launch exhausts the deadline", async () => {
        const { context } = createFakeBrowser(1500);
        const stealth = new StealthBrowser(true);

        await expect(stealth.withPage(() => "never", { timeout: 1500 })).rejects.toThrow(
            "Timed out launching the browser"
        );
        expect(context.newPage).not.toHaveBeenCalled();
        await stealth.close();
    });

    test("maps non-positive timeouts to unbounded Puppeteer launch timeout 0", async () => {
        createFakeBrowser(0);
        const stealth = new StealthBrowser(true);

        await stealth.withPage(
            (_, deadline) => {
                expect(deadline).toBeNull();
                return true;
            },
            { timeout: -1 }
        );

        expect(mockLaunch).toHaveBeenCalledWith(expect.objectContaining({ timeout: 0 }));
        await stealth.close();
    });

    test("closes the browser context and rethrows when aborted mid-callback", async () => {
        const { context } = createFakeBrowser(0);
        const stealth = new StealthBrowser(true);
        const controller = new AbortController();

        await expect(
            stealth.withPage(
                () => {
                    controller.abort(new DOMException("aborted", "AbortError"));
                    controller.signal.throwIfAborted();
                },
                { timeout: 1500, signal: controller.signal }
            )
        ).rejects.toThrow("aborted");

        expect(context.close).toHaveBeenCalled();
        await stealth.close();
    });
});
