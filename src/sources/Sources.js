import { fileURLToPath } from "node:url";

import AISourceTypes from "../structures/ai/AISourceTypes.js";

const Sources = Object.freeze({
    wikipedia: {
        type: AISourceTypes.wiki,
        priority: 1,
        options: {
            name: "Wikipedia",
            host: "wikipedia.org",
            language: "en",
            userAgent: "ElLevert/1.0 (Discord bot)"
        }
    },

    gregtech: {
        type: AISourceTypes.gameDocs,
        priority: 2,
        options: {
            name: "GregTech CEu reference",
            files: [fileURLToPath(new URL("./docs/gregtech.md", import.meta.url))]
        }
    },

    scriptDocs: {
        type: AISourceTypes.scriptDocs,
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
