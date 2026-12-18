import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../../../setupGlobals.js";
import { LoadStatus } from "../../../src/loaders/LoadStatus.js";
import CommandObjectLoader from "../../../src/loaders/command/CommandObjectLoader.js";
import TextCommand from "../../../src/structures/command/TextCommand.js";

let tempDir;

function createLogger() {
    return {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        log: vi.fn(),
        warn: vi.fn()
    };
}

class TestCommand extends TextCommand {}

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-command-object-loader-"));
});

afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("CommandObjectLoader branches", () => {
    test.each([
        ["return false;", LoadStatus.ignore],
        ["throw new TypeError('load failure');", LoadStatus.failed]
    ])("releases partial acquisitions once on %s and preserves the original result", async (action, status) => {
        const file = path.join(tempDir, "partial.js"),
            logger = createLogger();

        await fs.writeFile(
            file,
            `export default class Partial {
            static info = { name: "partial" };
            handler() {}
            load() { this.calls = 0; ${action} }
            unload() { this.calls++; throw new TypeError("cleanup failure"); }
        }`
        );

        const loader = new CommandObjectLoader(file, logger, { parent: { commandClass: TestCommand } });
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
        const file = path.join(tempDir, "command.js");
        await fs.writeFile(
            file,
            `export default class Example {
            static info = { name: "example" };
            handler() {}
            calls = 0;
            unload() { this.calls++; }
        }`
        );
        const loader = new CommandObjectLoader(file, createLogger(), { parent: { commandClass: TestCommand } });
        const [first] = await loader.load();
        const [second] = await loader.load();
        expect(first.calls).toBe(1);
        expect(second.calls).toBe(0);
        loader.dispose();
        loader.dispose();
        expect(second.calls).toBe(1);
    });

    test("ignores commands that opt out during load and reports load failures", async () => {
        const ignorePath = path.join(tempDir, "ignore.js");
        await fs.writeFile(
            ignorePath,
            'class IgnoreCommand { static info = { name: "ignore-me" }; load() { return false; } async handler() { return "ignore"; } }\n\nexport default IgnoreCommand;\n'
        );

        const ignoreLoader = new CommandObjectLoader(ignorePath, createLogger(), {
            parent: {
                commandClass: TestCommand,
                extraOptions: {
                    description: "from-parent"
                }
            }
        });

        await expect(ignoreLoader.load()).resolves.toEqual([expect.any(TestCommand), LoadStatus.ignore]);
        expect(ignoreLoader.data.description).toBe("from-parent");
        expect(ignoreLoader.getIgnoredMessage()).toBe("Didn't load command: ignore-me");

        const errorPath = path.join(tempDir, "error.js");
        await fs.writeFile(
            errorPath,
            'class ExplodeCommand { static info = { name: "explode" }; load() { throw new Error("boom"); } async handler() { return "explode"; } }\n\nexport default ExplodeCommand;\n'
        );

        const errorLoader = new CommandObjectLoader(errorPath, createLogger(), {
            throwOnFailure: false,
            parent: {
                commandClass: TestCommand,
                extraOptions: {}
            }
        });

        await expect(errorLoader.load()).resolves.toEqual([null, LoadStatus.failed]);
    });
});
