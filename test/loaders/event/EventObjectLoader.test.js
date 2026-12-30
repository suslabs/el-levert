import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../../../setupGlobals.js";
import { LoadStatus } from "../../../src/loaders/LoadStatus.js";
import EventObjectLoader from "../../../src/loaders/event/EventObjectLoader.js";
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

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-event-loader-"));
});

afterEach(async () => {
    for (const logger of loggers.splice(0)) {
        logger.end();
    }

    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("EventObjectLoader", () => {
    test("loads event modules into BotEvent instances", async () => {
        const eventPath = path.join(tempDir, "ready.js");

        await fs.writeFile(eventPath, 'export default { name: "ready", once: true, listener: () => "ok" };\n');

        const loader = new EventObjectLoader(eventPath, createSpiedLogger());

        await expect(loader.load()).resolves.toEqual([expect.anything(), LoadStatus.successful]);
        expect(loader.data.name).toBe("ready");
        expect(loader.data.once).toBe(true);
        expect(loader.getLoadedMessage()).toContain("ready");
    });
});

describe("Merged Branch Coverage", () => {
    let tempDir;

    beforeEach(async () => {
        tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-event-loader-branches-"));
    });

    afterEach(async () => {
        await fs.rm(tempDir, { recursive: true, force: true });
    });

    describe("EventObjectLoader branches", () => {
        test("propagates event construction failures when configured not to throw", async () => {
            const invalidPath = path.join(tempDir, "invalid.js");
            await fs.writeFile(invalidPath, 'export default { name: "", listener: null };\n');

            const loader = new EventObjectLoader(invalidPath, createSpiedLogger(), {
                throwOnFailure: false
            });

            await expect(loader.load()).resolves.toEqual([null, LoadStatus.failed]);
        });
    });
});
