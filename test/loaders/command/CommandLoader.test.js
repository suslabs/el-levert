import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import "../../../setupGlobals.js";

import { LoadStatus } from "../../../src/loaders/LoadStatus.js";
import CommandLoader from "../../../src/loaders/command/CommandLoader.js";
import TextCommand from "../../../src/structures/command/TextCommand.js";
import { createSilentLogger } from "../../helpers/runtimeHarness.js";

let tempDir;
const loggers = [];

function createSpiedLogger() {
    const logger = createSilentLogger();
    loggers.push(logger);

    vi.spyOn(logger, "debug");
    vi.spyOn(logger, "log");
    vi.spyOn(logger, "info");

    return logger;
}

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-tests-"));
});

afterEach(async () => {
    for (const logger of loggers.splice(0)) {
        logger.end();
    }

    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("CommandLoader", () => {
    test("keeps loader identities, paths and shared arrays consistent across individual removal and reuse", async () => {
        const logger = createSpiedLogger(),
            loader = new CommandLoader(tempDir, logger, { commandClass: TextCommand });

        for (const name of ["first", "second", "third"]) {
            await fs.writeFile(
                path.join(tempDir, name + ".js"),
                `export default class Example {
                static info = { name: "${name}" };
                handler() {}
                calls = 0;
                unload() {
                    this.calls++;
                    if (this.name === "second") { throw new TypeError("failed unload"); }
                }
            }`
            );
        }

        expect(loader.deleteData({})).toBe(false);
        const [commands] = await loader.load();
        const first = commands.find(command => command.name === "first");
        expect(loader.getLoader(first).data).toBe(first);
        expect(loader.deleteData(first, true)).toBe(LoadStatus.successful);
        expect(loader.deleteData(first, true)).toBe(LoadStatus.failed);
        expect(loader.deleteData(first)).toBe(false);
        expect(loader.getLoader(first)).toBeNull();
        expect(loader.getPath(first)).toBeNull();
        expect(first.calls).toBe(1);
        expect(commands).toHaveLength(2);
        const previous = commands.slice();

        const [current] = await loader.load();
        expect(commands).toEqual([]);
        expect(previous.map(command => command.calls)).toEqual([1, 1]);
        expect(logger.log).toHaveBeenCalledWith(
            "error",
            expect.stringContaining("second"),
            expect.objectContaining({ message: "failed unload" })
        );
        expect(current).toHaveLength(3);
        expect(loader.deleteCommands()).toBe(3);
        expect(current).toEqual([]);
        expect(loader.deleteCommands()).toBe(0);
    });

    test("releases already loaded siblings if strict loading aborts", async () => {
        const released = vi.fn();
        class Fixture extends TextCommand {
            unload() {
                released(this.name);
            }
        }

        await fs.writeFile(
            path.join(tempDir, "first.js"),
            'export default class First { static info = { name: "first" }; handler() {} }'
        );
        await fs.mkdir(path.join(tempDir, "nested"));
        await fs.writeFile(
            path.join(tempDir, "nested", "bad.js"),
            'export default class Bad { static info = { name: "bad" }; handler() {} load() { throw new TypeError("failed"); } }'
        );
        const loader = new CommandLoader(tempDir, null, { commandClass: Fixture, throwOnFailure: true });

        await expect(loader.load()).rejects.toThrow("failed");
        loader.dispose();
        expect(released.mock.calls).toEqual([["bad"], ["first"]]);
        expect(loader.loaders.size).toBe(0);
    });

    test("counts only the remaining entries when a child unload removes its parent", async () => {
        await fs.writeFile(
            path.join(tempDir, "parent.js"),
            'export default class Parent { static info = { name: "parent" }; handler() {} }'
        );
        await fs.writeFile(
            path.join(tempDir, "child.js"),
            'export default class Child { static info = { name: "child", parent: "parent", subcommand: true }; handler() {} }'
        );

        const loader = new CommandLoader(tempDir, null, { commandClass: TextCommand });
        const [commands] = await loader.load();
        const parent = commands.find(command => command.name === "parent"),
            child = commands.find(command => command.name === "child");

        parent.unload = vi.fn();
        child.unload = () => loader.deleteData(parent);
        expect(loader.deleteCommands()).toBe(1);
        expect(parent.unload).toHaveBeenCalledOnce();
        expect(commands).toEqual([]);
    });

    test("loads command modules from disk and ignores commands that opt out during load", async () => {
        const nestedDir = path.join(tempDir, "nested");
        const logger = createSpiedLogger();

        await fs.mkdir(nestedDir);
        await fs.writeFile(
            path.join(tempDir, "alpha.js"),
            'class AlphaCommand { static info = { name: "alpha", description: "Alpha" }; async handler() { return "ok"; } }\n\nexport default AlphaCommand;\n'
        );
        await fs.writeFile(
            path.join(nestedDir, "beta.js"),
            'class BetaCommand { static info = { name: "beta", aliases: ["b"] }; async handler() { return "beta"; } }\n\nexport default BetaCommand;\n'
        );
        await fs.writeFile(
            path.join(tempDir, "skip.js"),
            'class SkipCommand { static info = { name: "skip" }; load() { return false; } async handler() { return "skip"; } }\n\nexport default SkipCommand;\n'
        );

        const loader = new CommandLoader(tempDir, logger, {
            commandClass: TextCommand
        });

        await expect(loader.load()).resolves.toEqual([expect.any(Array), LoadStatus.successful]);
        expect(loader.commands.map(command => command.name).sort()).toEqual(["alpha", "beta"]);
        expect(loader.deleteCommands()).toBe(2);
    });
});
