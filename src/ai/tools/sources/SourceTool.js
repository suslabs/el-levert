import AITool from "../AITool.js";

import KnowledgeSourceTypes from "../../../sources/KnowledgeSourceTypes.js";

import { getClient } from "../../../LevertClient.js";

import AIError from "../../../errors/AIError.js";

class SourceTool extends AITool {
    static sourceType = null;

    constructor() {
        super();

        if (!KnowledgeSourceTypes.has(this.constructor.sourceType)) {
            throw new AIError("Source tool must have a valid source type");
        }
    }

    getSource() {
        return getClient().knowledgeManager.sources.get(this.constructor.sourceType);
    }

    isAvailable(session) {
        return this.getSource(session) !== null;
    }
}

export default SourceTool;
