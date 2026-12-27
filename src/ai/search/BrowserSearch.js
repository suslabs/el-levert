import SearchBackend from "./SearchBackend.js";

import Util from "../../util/Util.js";
import AbortContext from "../../util/misc/AbortContext.js";
import HTTPUtil from "../../util/vm/HTTPUtil.js";

import AIError from "../../errors/AIError.js";

class BrowserSearch extends SearchBackend {
    static $name = "browser";

    static url = "https://duckduckgo.com/";
    static resultSelector = "article[data-testid='result']";

    async search(query, limit, options) {
        const callOptions = AbortContext.resolve(options),
            url = HTTPUtil.appendQuery(BrowserSearch.url, { q: query, ia: "web" });

        const results = await this.browser.withPage(
            async (page, deadline = Util.createDeadline(callOptions.timeout)) => {
                const gotoTimeout = Util.getRemainingTime(deadline, -1, 1);

                await page.goto(url, {
                    waitUntil: "domcontentloaded",
                    timeout: gotoTimeout === -1 ? 0 : gotoTimeout
                });

                const waitTimeout = Util.getRemainingTime(deadline, -1, 1),
                    signals = [callOptions.signal, waitTimeout === -1 ? null : AbortSignal.timeout(waitTimeout)].filter(
                        Boolean
                    );

                await page.waitForSelector(
                    BrowserSearch.resultSelector,
                    Util.empty(signals) ? {} : { signal: AbortSignal.any(signals) }
                );

                // runs inside the page, so it can't use anything from this module
                return await page.$$eval(BrowserSearch.resultSelector, articles =>
                    articles.map(article => {
                        const link = article.querySelector("a[data-testid='result-title-a']"),
                            snippet = article.querySelector("[data-result='snippet']");

                        return {
                            title: link?.innerText ?? "",
                            url: link?.href ?? "",
                            snippet: snippet?.innerText ?? ""
                        };
                    })
                );
            },
            callOptions
        );

        const valid = results.filter(result => HTTPUtil.getHost(result.url) !== null);

        if (Util.empty(valid)) {
            throw new AIError("The browser search returned no results");
        }

        return this.formatResponse(
            valid
                .slice(0, limit)
                .map(result => this.formatResult(result.title.trim(), result.url, result.snippet.trim()))
        );
    }
}

export default BrowserSearch;
