import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

let runtime;
let tempDir;
let TextCommandManager;
let TestTextCommandManager;
let manager;

async function writeCommand(relPath, source) {
    const filePath = path.join(tempDir, relPath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, source);
}

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            wrapEvents: false
        }
    });

    tempDir = path.join(runtime.tempDir, "commands");
    await fs.mkdir(tempDir, { recursive: true });

    ({ default: TextCommandManager } = await import("../../../src/managers/command/TextCommandManager.js"));

    TestTextCommandManager = class TestTextCommandManager extends TextCommandManager {
        static $name = "testTextCommandManager";
    };
});

afterEach(async () => {
    manager?.unload();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("TextCommandManager", () => {
    test("loads real command files, parses commands, and formats grouped help", async () => {
        await writeCommand(
            "alpha.js",
            'class AlphaCommand { static info = { name: "alpha", prefix: "!", description: "Alpha", category: "info" }; async handler() { return "ok"; } }\n\nexport default AlphaCommand;'
        );
        await writeCommand(
            "zeta.js",
            'class ZetaCommand { static info = { name: "zeta", prefix: "!", aliases: ["z"], description: "Zeta", category: "misc" }; async handler() { return "ok"; } }\n\nexport default ZetaCommand;'
        );
        await writeCommand(
            "other.js",
            'class OtherCommand { static info = { name: "other", prefix: "!" }; async handler() { return "ok"; } }\n\nexport default OtherCommand;'
        );

        manager = new TestTextCommandManager(true, tempDir, "!");
        await manager.load();

        expect(manager.isCommand("!alpha")).toBe(true);
        expect(manager.isCommand("alpha")).toBe(false);
        expect(manager.getCommand("!z arg1 arg2")[0].name).toBe("zeta");
        expect(manager.getCommand("!z arg1 arg2")).toEqual([
            manager.searchCommands("zeta"),
            "z",
            "arg1 arg2",
            expect.objectContaining({
                name: "z",
                argsText: "arg1 arg2"
            })
        ]);

        const headers = vi.spyOn(manager, "_getCategoryHeaders");
        const names = vi.spyOn(manager, "_getCategoryCmdNames");
        const help = manager.getHelp(2);

        expect(headers).toHaveBeenCalledWith(expect.any(Map));
        expect(names).toHaveBeenCalledWith(headers.mock.calls[0][0], 2);
        expect(help.render(false)).toBe(
            "- other\n\n1. Information commands:\n  - alpha\n\n2. Misc commands:\n  - zeta/z"
        );
        const discordHelp = help.render(true);
        expect(discordHelp).toContain("`alpha`");
        expect(discordHelp).toContain("`zeta/z`");
    });
});
