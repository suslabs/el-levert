import SearchBackend from "./SearchBackend.js";

class TavilySearch extends SearchBackend {
    static $name = "tavily";
    static keyName = "tavilyKey";
    static url = "https://api.tavily.com/search";
    static maxSnippetLength = 1000;

    constructor(http, key) {
        super(http);
        this._key = key;
    }

    async search(query, limit, timeout) {
        const { results, images } = await this.postSearch(
            TavilySearch.url,
            { authorization: `Bearer ${this._key}` },
            { query, max_results: limit, search_depth: "basic", include_images: true },
            timeout
        );

        return this.formatResponse(
            results.map(result => this.formatResult(result.title, result.url, result.content ?? "")),
            images
        );
    }
}

export default TavilySearch;
