import SourceTool from "./SourceTool.js";

class ModpackSourceTool extends SourceTool {
    getSource(session) {
        return session.modpack?.sources.get(this.constructor.sourceType) ?? null;
    }
}

export default ModpackSourceTool;
