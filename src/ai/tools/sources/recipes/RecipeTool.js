import AITool from "../../AITool.js";

class RecipeTool extends AITool {
    isAvailable(session) {
        return session.modpack?.recipes != null;
    }
}

export default RecipeTool;
