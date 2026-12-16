import SearchBackend from "./SearchBackend.js";

class TavilySearch extends SearchBackend {
    static $name = "tavily";
    static keyName = "tavilyKey";
    static supportsImages = true;
    static url = "https://api.tavily.com/search";

    constructor(http, key) {
        super(http);

        this._key = key;
    }

    async search(query, limit, timeout, options) {
        const includeImages = options?.images === true;

        const { results, images } = await this.postSearch(
            TavilySearch.url,
            { authorization: `Bearer ${this._key}` },
            { query, max_results: limit, search_depth: "basic", include_images: includeImages },
            timeout
        );

        return this.formatResponse(
            results.map(result => this.formatResult(result.title, result.url, result.content ?? "")),
            includeImages ? images : []
        );
    }
}

export default TavilySearch;
