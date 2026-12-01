import AITool from "../../AITool.js";

class QuestTool extends AITool {
    isAvailable(session) {
        return session.modpack?.questbook != null;
    }

    formatSource(quest) {
        return `Quest "${quest.title}"`;
    }
}

export default QuestTool;
