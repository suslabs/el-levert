import ModpackSourceTool from "../ModpackSourceTool.js";

import KnowledgeSourceTypes from "../../../../sources/KnowledgeSourceTypes.js";

class QuestTool extends ModpackSourceTool {
    static sourceType = KnowledgeSourceTypes.questbook;

    formatSource(quest) {
        return `Quest "${quest.title}"`;
    }
}

export default QuestTool;
