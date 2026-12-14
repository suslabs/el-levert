import WebSearchBase from "./WebSearchBase.js";

import AIPhases from "../../../../structures/ai/AIPhases.js";

class SearchImagesTool extends WebSearchBase {
    static info = {
        name: "search_images",
        emoji: "🖼️",
        phase: AIPhases.searching,
        description:
            "Search the web for images and visual results (pictures, photos, diagrams, screenshots). Results include image URLs and matching pages to pass to show_image or attach_image.",
        parameters: WebSearchBase.searchParameters("Short image search query.")
    };

    static searchLabel = "web image search";
    static statusVerb = "Searching for images of";

    static resultFields = ["results", "images"];

    hasBackend(webSearcher) {
        return webSearcher.imageAvailable;
    }

    async runSearch(webSearcher, query, limit, timeout) {
        return await webSearcher.searchImages(query, limit, timeout);
    }
}

export default SearchImagesTool;
