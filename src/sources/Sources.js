import { fileURLToPath } from "node:url";

import WikiClient from "./WikiClient.js";
import DocsLibrary from "./DocsLibrary.js";

import KnowledgeSourceTypes from "./KnowledgeSourceTypes.js";

const Sources = Object.freeze({
    wikipedia: {
        type: KnowledgeSourceTypes.wiki,
        ref: WikiClient,
        priority: 1,
        options: {
            name: "Wikipedia",
            host: "wikipedia.org",
            language: "en",
            userAgent: "ElLevert/1.0 (Discord bot)"
        }
    },

    gregtech: {
        type: KnowledgeSourceTypes.gameDocs,
        ref: DocsLibrary,
        priority: 2,
        options: {
            name: "GregTech CEu reference",
            files: [fileURLToPath(new URL("./docs/gregtech.md", import.meta.url))]
        }
    },

    scriptDocs: {
        type: KnowledgeSourceTypes.scriptDocs,
        ref: DocsLibrary,
        priority: 1,
        options: {
            name: "script and CanvasKit docs",
            files: [fileURLToPath(new URL("./docs/scripts.md", import.meta.url))],
            urls: {
                "CanvasKit loader reference":
                    "https://raw.githubusercontent.com/Alex31TheDev/cycdraw/main/canvaskit/canvaskitloader.d.ts"
            }
        }
    }
});

export default Sources;
