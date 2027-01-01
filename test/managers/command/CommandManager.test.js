import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";
import ConfigLoader from "../../../src/loaders/config/ConfigLoader.js";

import config from "../../../config/config.json" assert { type: "json" };

let runtime;
let tempDir;
let PermissionManager;
let CommandManager;
let permManager;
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
            wrapEvents: false,
            cmdPrefix: "!",
            bridge: {
                botIds: ["bridge"],
                messageFormat: config.bridge.messageFormat
            },
            perm: {
                maxGroupNameLength: 16,
                tagModeratorLevel: 5,
                permissionAdminLevel: 8
            }
        }
    });

    tempDir = path.join(runtime.tempDir, "commands");
    await fs.mkdir(tempDir, { recursive: true });

    runtime.client.config.paths.commands = tempDir;
    runtime.client.config.paths.cliCommands = path.join(tempDir, "cli");
    runtime.client.config.paths.websocketCommands = path.join(tempDir, "websocket");
    new ConfigLoader(runtime.client.logger)._setBridgeBotConfig(runtime.client.config);
    runtime.client._setOtherConfigs();

    ({ default: PermissionManager } = await import("../../../src/managers/database/PermissionManager.js"));
    ({ default: CommandManager } = await import("../../../src/managers/command/CommandManager.js"));

    permManager = new PermissionManager(true);
    runtime.client.permManager = permManager;
    await permManager.load();
});

afterEach(async () => {
    manager?.unload();
    await permManager?.unload();
    await cleanupRuntime(runtime);
    runtime = null;
});

describe("CommandManager", () => {
    test("loads real command files, supports bridge-bot parsing, and filters by permission", async () => {
        await writeCommand(
            "help.js",
            'class HelpCommand { static info = { name: "help", prefix: "!", description: "Help", category: "info" }; async handler() { return "help"; } }\n\nexport default HelpCommand;'
        );
        await writeCommand(
            "admin.js",
            'class AdminCommand { static info = { name: "admin", prefix: "!", description: "Admin", category: "owner_only", allowed: 5 }; async handler() { return "admin"; } }\n\nexport default AdminCommand;'
        );
        await writeCommand(
            "cli/cli_only.js",
            'class CliOnlyCommand { static info = { name: "cli_only", prefix: "!" }; async handler() { return "cli"; } }\n\nexport default CliOnlyCommand;'
        );
        await writeCommand(
            "websocket/ws_only.js",
            'class WsOnlyCommand { static info = { name: "ws_only", prefix: "!" }; async handler() { return "ws"; } }\n\nexport default WsOnlyCommand;'
        );

        manager = new CommandManager(true);
        await manager.load();

        expect(manager.isCommand("!help", { author: { id: "user" } })).toBe(true);
        const message = "**Bridge User:** !admin --help";
        const bridge = { author: { id: "bridge" } };
        expect(manager.isCommand(message, bridge)).toBe(true);
        const [command, name, argsText, parsed] = manager.getCommand(message, bridge);
        expect(command).toBe(manager.searchCommands("admin"));
        expect(name).toBe("admin");
        expect(argsText).toBe("--help");
        expect(parsed).toMatchObject({ raw: message, content: "admin --help" });
        expect(manager.searchCommands("help").name).toBe("help");
        expect(manager.searchCommands("cli_only")).toBeNull();
        expect(manager.searchCommands("ws_only")).toBeNull();
        expect(manager.getAllowedCommands(0).map(command => command.name)).toEqual(["help"]);
        expect(
            manager
                .getAllowedCommands(5)
                .map(command => command.name)
                .sort()
        ).toEqual(["admin", "help"]);
        expect(manager.getHelp(0).render(true)).toContain("help");
    });

    test("uses the configured format for each bridge and matches a literal prefix", async () => {
        const settings = runtime.client.config;
        Object.assign(settings, {
            cmdPrefix: ".",
            bridge: {
                botIds: ["bridge", "relay"],
                messageFormats: {
                    bridge: "bridge (?<content>)",
                    relay: ["relay (?<content>)", "forwarded (?<content>)", "notice(?: (?<content>))?"]
                }
            }
        });
        new ConfigLoader(runtime.client.logger)._setBridgeBotConfig(settings);
        runtime.client._setOtherConfigs();

        await writeCommand(
            "help.js",
            'class HelpCommand { static info = { name: "help" }; async handler() { return "help"; } }\n\nexport default HelpCommand;'
        );
        manager = new CommandManager(true);
        await manager.load();

        const author = { id: "relay" };
        expect(manager.getCommand("forwarded .help extra\nline", { author }).slice(0, 3)).toEqual([
            manager.searchCommands("help"),
            "help",
            "extra\nline"
        ]);
        expect(manager.isCommand("relay xhelp", { author })).toBe(false);
        expect(manager.isCommand("bridge .help", { author })).toBe(false);
        expect(manager.isCommand("noise forwarded .help", { author })).toBe(false);
        expect(manager.isCommand("notice", { author })).toBe(true);
        expect(manager.getCommand("notice", { author })).toEqual([null, "", "", null]);
    });
});
