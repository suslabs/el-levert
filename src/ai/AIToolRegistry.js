import AITool from "./tools/AITool.js";
import * as Tools from "./tools/tools.js";

import AIPhases from "../structures/ai/AIPhases.js";

function isAvailable(tool, session) {
    return session.toolPolicy.allows(tool.name) && tool.isAvailable(session);
}

class AIToolRegistry {
    static unknownToolEmoji = "❔";

    constructor() {
        this.tools = new Map(Object.values(Tools).map(_class => [_class.info.name, new _class()]));
    }

    async load(aiManager) {
        await Promise.all(Array.from(this.tools.values(), tool => tool.load(aiManager)));
    }

    getRegisteredNames() {
        return Array.from(this.tools.keys());
    }

    getAvailable(session) {
        return Array.from(this.tools.values()).filter(tool => isAvailable(tool, session));
    }

    getDeclarations(session) {
        return this.getAvailable(session).map(tool => tool.declaration);
    }

    getNames(session) {
        return this.getAvailable(session).map(tool => tool.name);
    }

    getTriageTools() {
        return Array.from(this.tools.values()).filter(
            tool => tool.enabled && tool.constructor.triageSpec != null && typeof tool.preLookup === "function"
        );
    }

    getPreLookupTools(session) {
        return this.getAvailable(session)
            .filter(tool => tool.constructor.lookupSpec != null && typeof tool.preLookup === "function")
            .sort((a, b) => (a.constructor.lookupSpec.order ?? 0) - (b.constructor.lookupSpec.order ?? 0));
    }

    get(name, session) {
        const tool = this.tools.get(name);
        return typeof tool !== "undefined" && isAvailable(tool, session) ? tool : null;
    }

    getLogName(name) {
        return this.tools.get(name)?.name ?? "unknown";
    }

    getMaxCalls(name) {
        return this.tools.get(name)?.constructor.maxCalls ?? Infinity;
    }

    hasFindings(name, res) {
        const tool = this.tools.get(name);
        return typeof tool !== "undefined" ? tool.hasFindings(res) : AITool.hasBaseFindings(res);
    }

    getSources(name, res) {
        const tool = this.tools.get(name);
        return typeof tool !== "undefined" ? tool.getSources(res) : [];
    }

    createStep(name, args, session) {
        const tool = this.get(name, session);

        if (tool === null) {
            return { phase: AIPhases.thinking, emoji: AIToolRegistry.unknownToolEmoji, status: `Calling ${name}` };
        }

        return tool.createStep(args);
    }

    async execute(name, args, session) {
        const tool = this.get(name, session);

        if (tool === null) {
            return { error: `Unknown tool "${name}".` };
        }

        return await tool.execute(args, session);
    }
}

export default AIToolRegistry;
