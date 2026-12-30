import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";
import Util from "../../../src/util/Util.js";
import ArrayUtil from "../../../src/util/ArrayUtil.js";

let runtime;
let tempDir;
let BaseCommandManager;
let TextCommand;
let TestManager;
let manager;

async function writeCommand(relPath, source) {
    const filePath = path.join(tempDir, relPath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, source);
}

function trackCommands(onLoad) {
    const active = new Map(),
        released = [];

    TestManager.commandClass = class extends TextCommand {
        load() {
            active.set(this, setInterval(() => {}, Util.durationMillis.minute).unref());
            return onLoad?.(this);
        }

        unload() {
            clearInterval(active.get(this));
            active.delete(this);
            released.push(this);
        }
    };

    return { active, released };
}

async function writeTree() {
    await writeCommand(
        "root.js",
        'export default class Root { static info = { name: "root", subcommands: ["child"] }; handler() {} }'
    );
    await writeCommand(
        "child.js",
        'export default class Child { static info = { name: "child", aliases: ["c"], parent: "root", subcommand: true }; handler() {} }'
    );
}

beforeEach(async () => {
    manager = null;

    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false,
        config: {
            wrapEvents: false
        }
    });

    tempDir = path.join(runtime.tempDir, "commands");
    await fs.mkdir(tempDir, { recursive: true });

    ({ default: BaseCommandManager } = await import("../../../src/managers/command/BaseCommandManager.js"));
    ({ default: TextCommand } = await import("../../../src/structures/command/TextCommand.js"));

    TestManager = class TestManager extends BaseCommandManager {
        static $name = "testCommandManager";
        static commandClass = TextCommand;
    };
});

afterEach(async () => {
    manager?.unload();
    manager = null;
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("BaseCommandManager", () => {
    test("loads real command files, binds subcommands, drops duplicates/orphans, and deletes trees", async () => {
        const { active, released } = trackCommands();
        await writeCommand(
            "tag.js",
            'class TagCommand { static info = { name: "tag", prefix: "!", description: "tag", subcommands: ["add"] }; async handler() { return "tag"; } }\n\nexport default TagCommand;'
        );
        await writeCommand(
            "add.js",
            'class AddCommand { static info = { name: "add", prefix: "!", parent: "tag", subcommand: true }; async handler() { return "add"; } }\n\nexport default AddCommand;'
        );
        await writeCommand(
            "orphan.js",
            'class OrphanCommand { static info = { name: "orphan", prefix: "!", parent: "ghost", subcommand: true }; async handler() { return "orphan"; } }\n\nexport default OrphanCommand;'
        );
        await writeCommand(
            "dupe-a.js",
            'class AlphaACommand { static info = { name: "alpha", prefix: "!", description: "A" }; async handler() { return "a"; } }\n\nexport default AlphaACommand;'
        );
        await writeCommand(
            "dupe-b.js",
            'class AlphaBCommand { static info = { name: "alpha", prefix: "!", description: "B" }; async handler() { return "b"; } }\n\nexport default AlphaBCommand;'
        );

        manager = new TestManager(true, tempDir);
        const loadRes = await manager.load();

        expect(loadRes).toBeTruthy();
        expect(manager.commands.map(command => command.name).sort()).toEqual(["add", "alpha", "tag"]);
        expect(manager.searchCommands("tag").getSubcmd("add").name).toBe("add");
        expect(manager.commands.some(command => command.name === "orphan")).toBe(false);
        expect(released.map(command => command.name)).toEqual(["alpha", "orphan"]);
        expect(active.size).toBe(3);

        for (const command of released) {
            expect(manager._commandLoader.getLoader(command)).toBeNull();
            expect(manager._commandLoader.getPath(command)).toBeNull();
        }

        const parent = manager.searchCommands("tag");
        const child = parent.getSubcmd("add");
        expect(manager.deleteCommand(parent)).toBe(true);
        expect(released.slice(2)).toEqual([child, parent]);
        expect(manager.commands.map(command => command.name)).toEqual(["alpha"]);
        expect(manager.deleteCommands()).toBe(1);
        expect(manager.commands).toEqual([]);
        expect(active.size).toBe(0);
        expect(new Set(released).size).toBe(5);
        manager = null;
    });

    test("removes child aliases and file ownership, and respects parent-only deletion", async () => {
        const { active, released } = trackCommands();
        await writeTree();
        manager = new TestManager(true, tempDir);
        await manager.load();

        const loader = manager._commandLoader,
            parent = manager.searchCommands("root"),
            child = parent.getSubcmd("c");

        expect(manager.deleteSubcommand(child, null, true)).toBe(true);
        expect(parent.getSubcmd("c")).toBeNull();
        expect(parent.getSubcmd("child")).toBeNull();
        expect(loader.getLoader(child)).toBeNull();
        expect(loader.getPath(child)).toBeNull();
        expect(manager.deleteSubcommand(child)).toBe(false);
        expect(() => manager.deleteSubcommand(child, parent, true)).toThrow("Couldn't delete");
        expect(released).toEqual([child]);
        expect(active.has(parent)).toBe(true);

        await manager.load();
        const next = manager.searchCommands("root"),
            retained = next.getSubcmd("c");
        expect(manager.deleteCommand(next, false, true)).toBe(true);
        expect(manager.commands).toEqual([retained]);
        expect(active.has(retained)).toBe(true);
        expect(manager.unload()).toBe(1);
        expect(manager.unload()).toBe(0);
        expect(released).toEqual([child, parent, next, retained]);
        expect(active.size).toBe(0);
    });

    test("disposes each generation child first including failed binding", async () => {
        const { active, released } = trackCommands();
        await writeTree();
        manager = new TestManager(true, tempDir);
        await manager.load();

        for (let i = 0; i < 2; i++) {
            const parent = manager.searchCommands("root"),
                child = parent.getSubcmd("c");
            await manager.reloadCommands();
            expect(released.slice(-2)).toEqual([child, parent]);
            expect(active.size).toBe(2);
        }

        vi.spyOn(manager, "bindSubcommand").mockImplementationOnce(() => {
            throw new TypeError("binding failure");
        });
        await expect(manager.reloadCommands()).rejects.toThrow("binding failure");
        expect(manager.commands).toEqual([]);
        expect(manager.unload()).toBe(0);
        expect(active.size).toBe(0);
        expect(released.map(command => command.name)).toEqual(Array(4).fill(["child", "root"]).flat());
        expect(new Set(released).size).toBe(8);
    });

    test.each(["reload", "shutdown", "late failure"])("retires a pending load overtaken by %s", async mode => {
        let enter, resume;
        const started = new Promise(resolve => {
                enter = resolve;
            }),
            pending = new Promise(resolve => {
                resume = resolve;
            });
        let first = true;
        const { active, released } = trackCommands(async command => {
            if (first) {
                first = false;
                enter(command);
                await pending;
                if (mode === "late failure") {
                    throw new TypeError("late failure");
                }
            }
        });
        await writeCommand("alpha.js", 'export default class Alpha { static info = { name: "alpha" }; handler() {} }');
        manager = new TestManager(true, tempDir);
        const load = manager.reloadCommands();
        const old = await started;
        if (mode === "shutdown") {
            manager.unload();
        } else {
            await manager.reloadCommands();
        }

        const current = manager.searchCommands("alpha");
        resume();
        await expect(load).resolves.toBeNull();
        expect(manager.searchCommands("alpha")).toBe(current);
        expect(released).toEqual([old]);
        expect(active.size).toBe(mode === "shutdown" ? 0 : 1);
        manager.unload();
        expect(active.size).toBe(0);
    });

    test("reloads commands from disk through the real loader lifecycle", async () => {
        await writeCommand(
            "alpha.js",
            'class AlphaCommand { static info = { name: "alpha", prefix: "!", description: "A" }; async handler() { return "a"; } }\n\nexport default AlphaCommand;'
        );

        manager = new TestManager(true, tempDir);
        await manager.load();
        expect(manager.searchCommands("alpha")).not.toBeNull();

        await writeCommand(
            "beta.js",
            'class BetaCommand { static info = { name: "beta", prefix: "!", description: "B" }; async handler() { return "b"; } }\n\nexport default BetaCommand;'
        );

        await manager.reloadCommands();
        expect(manager.searchCommands("alpha")).not.toBeNull();
        expect(manager.searchCommands("beta")).not.toBeNull();
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;
    let BaseCommandManager;
    let TextCommand;
    let TestManager;

    function createCommand(name, options = {}) {
        class StubTextCommand extends TextCommand {
            handler() {}
        }

        const command = new StubTextCommand({
            name,
            subcommands: options.subcommands ?? [],
            subcommand: options.subcommand ?? false,
            parent: options.parent ?? ""
        });

        if (options.parentCmd) {
            command.bind(options.parentCmd);
        }

        return command;
    }

    beforeEach(async () => {
        runtime = await createRuntime({
            loadManagers: false,
            loadVMs: false,
            config: {
                wrapEvents: false
            }
        });

        ({ default: BaseCommandManager } = await import("../../../src/managers/command/BaseCommandManager.js"));
        ({ default: TextCommand } = await import("../../../src/structures/command/TextCommand.js"));

        TestManager = class TestManager extends BaseCommandManager {
            static $name = "testCommandManager";
            static commandClass = TextCommand;
        };
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await cleanupRuntime(runtime);
        runtime = null;
    });

    describe("BaseCommandManager branch coverage", () => {
        test("covers command deletion and subcommand binding edge cases", async () => {
            const CommandLoader = (await import("../../../src/loaders/command/CommandLoader.js")).default,
                manager = new TestManager(true, runtime.tempDir);

            const partial = new CommandLoader(runtime.tempDir, runtime.client.logger, { commandClass: TextCommand }),
                deleteSpy = vi.spyOn(partial, "deleteCommands");
            manager._commandLoader = partial;

            expect(manager.deleteCommands()).toBe(0);
            expect(deleteSpy).toHaveBeenCalledOnce();
            expect("_commandLoader" in manager).toBe(false);
            expect(manager.getCommands()).toEqual([]);
            expect(manager.searchCommands("missing")).toBeNull();

            const parent = createCommand("tag", {
                    subcommands: ["add"]
                }),
                subcmd = createCommand("add", {
                    subcommand: true,
                    parent: "tag"
                }),
                orphan = createCommand("orphan", {
                    subcommand: true,
                    parent: "ghost"
                });

            const addSpy = vi.spyOn(parent, "addSubcommand"),
                removeSpy = vi.spyOn(parent, "removeSubcommand");

            manager.commands = [parent, subcmd, orphan];

            expect(manager.bindSubcommand(parent, "missing")).toBe(false);
            expect(manager._bindSubcommands()).toBe(1);
            expect(addSpy).toHaveBeenCalledWith(subcmd);
            expect(manager.commands).not.toContain(orphan);
            expect(manager.getCommands()).toEqual([parent]);
            expect(manager.getCommands(true)).toContain(subcmd);
            expect(manager.searchCommands("tag")).toBe(parent);

            expect(() => manager.deleteCommand(subcmd)).toThrow("Can only delete parent commands");
            expect(() => manager.deleteSubcommand(parent)).toThrow("Can only delete subcommands");

            const solo = createCommand("solo");
            expect(manager.deleteSubcommands(solo)).toBe(false);
            expect(() => manager.deleteSubcommands(solo, true)).toThrow("Command has no subcommands");

            const missingSubcmd = createCommand("gone", {
                subcommand: true,
                parent: parent.name,
                parentCmd: parent
            });

            expect(() => manager.deleteSubcommand(missingSubcmd, parent, true)).toThrow(
                `Couldn't delete subcommand "gone" of parent command "${parent.name}"`
            );
            expect(manager.deleteSubcommand(subcmd, parent)).toBe(true);
            expect(removeSpy).toHaveBeenCalledWith(subcmd);

            manager.commands = [parent];
            parent.removeSubcommands();

            expect(manager.deleteCommand(parent, false)).toBe(true);
            expect(manager.commands).toEqual([]);
        });

        test("covers duplicate pruning, empty subcommand loads, and failed command loads", async () => {
            const CommandLoader = (await import("../../../src/loaders/command/CommandLoader.js")).default,
                manager = new TestManager(true, runtime.tempDir);

            const loader = new CommandLoader(runtime.tempDir, runtime.client.logger, { commandClass: TextCommand });
            loader.loaded = true;
            vi.spyOn(loader, "deleteData").mockImplementation(command =>
                Util.first(ArrayUtil.removeItem(manager.commands, command))
            );
            vi.spyOn(loader, "getPath").mockReturnValue("duplicate.js");
            manager._commandLoader = loader;

            const alpha = createCommand("alpha"),
                duplicateAlpha = createCommand("alpha"),
                parent = createCommand("parent"),
                orphan = createCommand("child", {
                    subcommand: true,
                    parent: "parent"
                });

            manager.commands = [alpha, duplicateAlpha, parent, orphan];

            manager._deleteDuplicateCommands();
            expect(manager._commandLoader.deleteData).toHaveBeenCalledWith(alpha, false);

            expect(manager.commands.map(command => command.name)).toEqual(["alpha", "parent", "child"]);
            expect(manager._bindSubcommands()).toBe(0);
            expect(manager.commands.map(command => command.name)).toEqual(["alpha", "parent"]);
        });
    });
});
