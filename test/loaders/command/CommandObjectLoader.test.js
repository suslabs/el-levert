import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../../../setupGlobals.js";
import { LoadStatus } from "../../../src/loaders/LoadStatus.js";
import CommandLoader from "../../../src/loaders/command/CommandLoader.js";
import CommandObjectLoader from "../../../src/loaders/command/CommandObjectLoader.js";
import TextCommand from "../../../src/structures/command/TextCommand.js";
import { createSilentLogger } from "../../helpers/runtimeHarness.js";

let tempDir;
const loggers = [];

function createSpiedLogger() {
    const logger = createSilentLogger();
    loggers.push(logger);

    vi.spyOn(logger, "debug");
    vi.spyOn(logger, "error");
    vi.spyOn(logger, "info");
    vi.spyOn(logger, "log");
    vi.spyOn(logger, "warn");

    return logger;
}

class TestCommand extends TextCommand {}

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-command-object-loader-"));
});

afterEach(async () => {
    for (const logger of loggers.splice(0)) {
        logger.end();
    }

    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("CommandObjectLoader branches", () => {
    test.each([
        ["return false;", LoadStatus.ignore],
        ["throw new TypeError('load failure');", LoadStatus.failed]
    ])("releases partial acquisitions once on %s and preserves the original result", async (action, status) => {
        const file = path.join(tempDir, "partial.js"),
            logger = createSpiedLogger(),
            parent = new CommandLoader(tempDir, logger, { commandClass: TestCommand });

        await fs.writeFile(
            file,
            `export default class Partial {
            static info = { name: "partial" };
            handler() {}
            load() { this.calls = 0; ${action} }
            unload() { this.calls++; throw new TypeError("cleanup failure"); }
        }`
        );

        const loader = new CommandObjectLoader(file, logger, { parent });
        const [result, actual] = await loader.load();

        expect(actual).toBe(status);
        loader.dispose();
        expect(loader.data.calls).toBe(1);
        expect(logger.log).toHaveBeenCalledWith(
            "error",
            expect.stringContaining("partial"),
            expect.objectContaining({ message: "cleanup failure" })
        );

        if (status === LoadStatus.ignore) {
            expect(result).toBe(loader.data);
            expect(logger.log).toHaveBeenCalledWith("debug", loader.getIgnoredMessage());
        } else {
            expect(result).toBeNull();
            expect(logger.log).toHaveBeenCalledWith(
                "error",
                expect.any(String),
                expect.objectContaining({ message: "load failure" })
            );
        }
    });

    test("reuses the file loader without retaining or releasing an instance twice", async () => {
        const file = path.join(tempDir, "command.js"),
            logger = createSpiedLogger(),
            parent = new CommandLoader(tempDir, logger, { commandClass: TestCommand });

        await fs.writeFile(
            file,
            `export default class Example {
            static info = { name: "example" };
            handler() {}
            calls = 0;
            unload() { this.calls++; }
        }`
        );
        const loader = new CommandObjectLoader(file, logger, { parent });
        const [first] = await loader.load();
        const [second] = await loader.load();
        expect(first.calls).toBe(1);
        expect(second.calls).toBe(0);
        loader.dispose();
        loader.dispose();
        expect(second.calls).toBe(1);
    });

    test("ignores commands that opt out during load and reports load failures", async () => {
        const ignorePath = path.join(tempDir, "ignore.js"),
            logger = createSpiedLogger();

        await fs.writeFile(
            ignorePath,
            'class IgnoreCommand { static info = { name: "ignore-me" }; load() { return false; } async handler() { return "ignore"; } }\n\nexport default IgnoreCommand;\n'
        );

        const ignoreParent = new CommandLoader(tempDir, logger, {
            commandClass: TestCommand,
            extraOptions: {
                description: "from-parent"
            }
        });
        const ignoreLoader = new CommandObjectLoader(ignorePath, logger, { parent: ignoreParent });

        await expect(ignoreLoader.load()).resolves.toEqual([expect.any(TestCommand), LoadStatus.ignore]);
        expect(ignoreLoader.data.description).toBe("from-parent");
        expect(ignoreLoader.getIgnoredMessage()).toBe("Didn't load command: ignore-me");

        const errorPath = path.join(tempDir, "error.js");
        await fs.writeFile(
            errorPath,
            'class ExplodeCommand { static info = { name: "explode" }; load() { throw new Error("boom"); } async handler() { return "explode"; } }\n\nexport default ExplodeCommand;\n'
        );

        const errorParent = new CommandLoader(tempDir, logger, {
            commandClass: TestCommand,
            extraOptions: {}
        });
        const errorLoader = new CommandObjectLoader(errorPath, logger, {
            throwOnFailure: false,
            parent: errorParent
        });

        await expect(errorLoader.load()).resolves.toEqual([null, LoadStatus.failed]);
    });
});
