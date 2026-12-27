import puppeteer from "puppeteer-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";

import BrowserProxy from "./BrowserProxy.js";

import Util from "../../util/Util.js";
import AbortContext from "../../util/misc/AbortContext.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import AIError from "../../errors/AIError.js";

puppeteer.use(StealthPlugin());

class StealthBrowser {
    static launchArgs = ["--disable-dev-shm-usage", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"];
    static viewport = { width: 1366, height: 900 };
    static skippedResources = new Set(["image", "media", "font"]);

    constructor(allowLocalhostRequests) {
        this._proxy = allowLocalhostRequests ? null : new BrowserProxy();
        this._launching = null;
        this._closed = false;
    }

    async withPage(callback, options) {
        const { timeout, signal } = AbortContext.resolve(options);
        signal?.throwIfAborted();

        const deadline = Util.createDeadline(timeout);

        try {
            const remaining = Util.getRemainingTime(deadline, -1, 1),
                browser = await this._getBrowser(remaining === -1 ? 0 : remaining);

            signal?.throwIfAborted();

            if (Util.getRemainingTime(deadline) === 0) {
                throw new AIError("Timed out launching the browser");
            }

            const context = await browser.createBrowserContext({ downloadBehavior: { policy: "deny" } }),
                onAbort = () => {
                    if (browser.connected) {
                        void context.close().catch(() => {});
                    }
                };

            signal?.addEventListener("abort", onAbort, { once: true });

            try {
                signal?.throwIfAborted();

                const page = await context.newPage();
                await StealthBrowser._preparePage(page);
                return await callback(page, deadline);
            } finally {
                signal?.removeEventListener("abort", onAbort);

                if (browser.connected) {
                    await context.close().catch(() => {});
                }
            }
        } catch (err) {
            if (signal?.aborted || err instanceof AIError) {
                throw err;
            }

            throw new AIError(err.message);
        }
    }

    async close() {
        this._closed = true;

        try {
            const browser = await this._launching?.catch(() => null);
            await browser?.close();
        } finally {
            await this._proxy?.close();
        }
    }

    static async _preparePage(page) {
        await page.setViewport(StealthBrowser.viewport);
        await page.setRequestInterception(true);

        page.on("request", request => {
            if (
                HTTPUtil.getHost(request.url()) === null ||
                StealthBrowser.skippedResources.has(request.resourceType())
            ) {
                return request.abort();
            }

            return request.continue();
        });
    }

    async _launch(timeout) {
        const args = [...StealthBrowser.launchArgs];

        if (this._proxy !== null) {
            const port = await this._proxy.start();
            args.push(`--proxy-server=http://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>", "--disable-quic");
        }

        const launchTimeout = Util.normalizeLimit(timeout);

        try {
            return await puppeteer.launch({
                headless: true,
                args,
                timeout: launchTimeout === -1 ? 0 : launchTimeout
            });
        } catch (err) {
            await this._proxy?.close();
            throw err;
        }
    }

    _getBrowser(timeout) {
        if (this._closed) {
            throw new AIError("The browser has been closed");
        }

        this._launching ??= this._launch(timeout).then(
            browser => {
                browser.once("disconnected", () => {
                    this._launching = null;
                });
                return browser;
            },
            err => {
                this._launching = null;
                throw err;
            }
        );

        return this._launching;
    }
}

export default StealthBrowser;
