import Util from "../../util/Util.js";
import AbortContext from "../../util/misc/AbortContext.js";
import HTMLUtil from "../../util/misc/HTMLUtil.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";
import { isSuccessStatus } from "../../util/misc/HttpStatusCodes.js";

import AIError from "../../errors/AIError.js";

// Evaluated in Chromium, so this function only uses DOM globals and passed helpers.
function pageText(minLength, maxImages, isWebImageUrl) {
    const doc = globalThis.document,
        text = (doc.querySelector("main, article") ?? doc.body)?.innerText.trim() ?? "";

    if (text.length < minLength) {
        return null;
    }

    const urls = new Set(),
        meta = doc.querySelectorAll("meta[property='og:image'], meta[name='twitter:image']");

    for (const el of meta) {
        const content = el.getAttribute("content");

        if (isWebImageUrl(content)) {
            urls.add(content);
        }
    }

    const root = doc.querySelector("main, article") ?? doc.body;

    for (const img of root?.querySelectorAll("img") ?? []) {
        const src = img.currentSrc || img.src;

        if (!isWebImageUrl(src)) {
            continue;
        }

        if (img.naturalWidth > 0 && img.naturalWidth < 64 && img.naturalHeight > 0 && img.naturalHeight < 64) {
            continue;
        }

        urls.add(src);

        if (urls.size >= maxImages) {
            break;
        }
    }

    return { title: doc.title, text, images: Array.from(urls) };
}

class PageReader {
    static accept = "text/html,text/plain,application/json;q=0.9,*/*;q=0.5";
    static minTextLength = 200;
    static renderWait = 2 * Util.durationMillis.second;

    constructor(http, browser) {
        this.http = http;
        this.browser = browser;
    }

    async read(url, options) {
        if (HTTPUtil.getHost(url) === null) {
            throw new AIError("Only absolute http(s) URLs are supported");
        }

        const callOptions = AbortContext.resolve(options);
        callOptions.signal?.throwIfAborted();

        const deadline = Util.createDeadline(callOptions.timeout);

        const res = await this.http.request({
            url,
            headers: { accept: PageReader.accept },
            responseType: "text",
            ...callOptions,
            validateStatus: () => true
        });

        const contentType = HTTPUtil.getContentType(res.headers),
            isHtml = contentType.includes("html");

        const original = isSuccessStatus(res.status) ? PageReader._toPage(res.data, contentType, isHtml, url) : null;

        if (original !== null && (!isHtml || original.text.length >= PageReader.minTextLength)) {
            return original;
        }

        callOptions.signal?.throwIfAborted();

        const remaining = Util.getRemainingTime(deadline);

        if (this.browser !== null && remaining !== 0) {
            try {
                const rendered = await this._render(url, { timeout: remaining, signal: callOptions.signal });

                if (original === null || rendered.text.length > original.text.length) {
                    return rendered;
                }
            } catch (err) {
                if (callOptions.signal?.aborted || original === null || !(err instanceof AIError)) {
                    throw err;
                }
            }
        }

        if (original !== null) {
            return original;
        }

        throw new AIError(`HTTP ${res.status}`, res.status);
    }

    static _toPage(data, contentType, isHtml, url) {
        if (contentType.startsWith("image/")) {
            throw new AIError("This URL is an image; use inspect_image");
        } else if (isHtml) {
            const page = HTMLUtil.toText(data),
                images = HTMLUtil.extractImages(data, url);

            return Util.empty(images) ? page : { ...page, images };
        }

        return { title: "", text: String(data) };
    }

    static _createPageReader(fn, utils) {
        const declarations = Object.entries(utils)
            .map(([name, util]) => `const ${name} = ${util.toString()};`)
            .join("\n");

        return new Function(
            "minLength",
            "maxImages",
            `${declarations}\nreturn (${fn.toString()})(minLength, maxImages, ${Object.keys(utils).join(", ")});`
        );
    }

    static _readPage = PageReader._createPageReader(pageText, { isWebImageUrl: HTMLUtil.isWebImageUrl });

    static async _readRendered(page, timeout) {
        let rendered;

        try {
            const content = await page.waitForFunction(
                PageReader._readPage,
                { timeout },
                PageReader.minTextLength,
                HTMLUtil.maxExtractedImages
            );

            try {
                rendered = await content.jsonValue();
            } finally {
                await content.dispose();
            }
        } catch (err) {
            if (err.name !== "TimeoutError") {
                throw err;
            }

            rendered = await page.evaluate(PageReader._readPage, 0, HTMLUtil.maxExtractedImages);
        }

        if (rendered != null && Util.empty(rendered.images)) {
            delete rendered.images;
        }

        return rendered;
    }

    async _render(url, options) {
        const callOptions = AbortContext.resolve(options);

        return await this.browser.withPage(async (page, deadline = Util.createDeadline(callOptions.timeout)) => {
            const remaining = Util.getRemainingTime(deadline);

            if (remaining === 0) {
                throw new AIError("Timed out opening the page");
            }

            const res = await page.goto(url, {
                waitUntil: "domcontentloaded",
                timeout: remaining === -1 ? 0 : remaining
            });

            if (res === null || HTTPUtil.getHost(res.url()) === null) {
                throw new AIError("The browser returned no HTTP page");
            } else if (!isSuccessStatus(res.status())) {
                throw new AIError(`HTTP ${res.status()}`, res.status());
            } else if (HTTPUtil.getContentType(res.headers()).startsWith("image/")) {
                throw new AIError("This URL is an image; use inspect_image");
            }

            const wait = Util.getRemainingTime(deadline, PageReader.renderWait, 1);
            return await PageReader._readRendered(page, wait);
        }, callOptions);
    }
}

export default PageReader;
