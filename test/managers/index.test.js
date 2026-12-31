import { describe, expect, test } from "vitest";

import managers from "../../src/managers/index.js";

describe("managers index", () => {
    test("compiles the real manager exports by runtime names", () => {
        expect(Object.keys(managers).sort()).toEqual([
            "aiManager",
            "cliCommandManager",
            "commandManager",
            "gatewayManager",
            "inputManager",
            "knowledgeManager",
            "modpackManager",
            "permManager",
            "reminderManager",
            "serverManager",
            "tagManager",
            "userManager",
            "websocketCommandManager"
        ]);
    });
});
