import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import "../../../setupGlobals.js";

import SqliteDatabase from "../../../src/database/drivers/sqlite/SqliteDatabase.js";
import DirectoryLoader from "../../../src/loaders/DirectoryLoader.js";
import { LoadStatus } from "../../../src/loaders/LoadStatus.js";
import QueryLoader from "../../../src/loaders/query/QueryLoader.js";
import { createSilentLogger } from "../../helpers/runtimeHarness.js";

let tempDir,
    db = null,
    logger = null;

function createSpiedLogger() {
    logger = createSilentLogger();

    vi.spyOn(logger, "debug");
    vi.spyOn(logger, "info");
    vi.spyOn(logger, "error");
    vi.spyOn(logger, "warn");
    vi.spyOn(logger, "log");

    return logger;
}

beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "el-levert-query-loader-"));
});

afterEach(async () => {
    await db?.close();
    db = null;

    logger?.end();
    logger = null;

    vi.restoreAllMocks();
    await fs.rm(tempDir, { recursive: true, force: true });
});

describe("QueryLoader", () => {
    test("loads create text and grouped query strings from disk", async () => {
        const nestedDir = path.join(tempDir, "nested", "deep");
        const spiedLogger = createSpiedLogger();
        const rewriteFunc = vi.fn();

        await fs.mkdir(nestedDir, { recursive: true });
        await fs.writeFile(path.join(tempDir, "create.sql"), "CREATE TABLE Items (value TEXT);");
        await fs.writeFile(path.join(tempDir, "insert.sql"), "INSERT INTO Items VALUES ($value);");
        await fs.writeFile(path.join(nestedDir, "fetch.sql"), "SELECT * FROM Items WHERE value = $value;");
        await fs.writeFile(path.join(tempDir, "ignore.txt"), "ignored");

        const loader = new QueryLoader(tempDir, spiedLogger, {
            rewriteQueryStrings: rewriteFunc
        });

        await expect(loader.load()).resolves.toEqual([
            {
                queries: {
                    insert: "INSERT INTO Items VALUES ($value);"
                },
                nestedQueries: {
                    fetch: "SELECT * FROM Items WHERE value = $value;"
                }
            },
            LoadStatus.successful
        ]);

        expect(loader.createString).toBe("CREATE TABLE Items (value TEXT);");
        expect(loader.createQueries).toEqual(["CREATE TABLE Items (value TEXT);"]);
        expect(loader.queryStrings).toEqual({
            queries: {
                insert: "INSERT INTO Items VALUES ($value);"
            },
            nestedQueries: {
                fetch: "SELECT * FROM Items WHERE value = $value;"
            }
        });
        expect(loader.queries).toEqual(loader.queryStrings);
        expect(rewriteFunc).not.toHaveBeenCalled();
        expect(spiedLogger.log).toHaveBeenCalledWith("info", "Loaded query: create");
        expect(spiedLogger.log).toHaveBeenCalledWith("info", "Loaded query: insert");
        expect(spiedLogger.log).toHaveBeenCalledWith("info", "Loaded query: fetch");
    });

    test("rewrites query strings, prepares statements, and finalizes them on delete", async () => {
        const tagDir = path.join(tempDir, "tag");
        const spiedLogger = createSpiedLogger();

        await fs.mkdir(tagDir, { recursive: true });
        await fs.writeFile(
            path.join(tempDir, "create.sql"),
            `
            CREATE TABLE Tags (aliasName TEXT);
            ---
            CREATE TABLE TagUsage (name TEXT);
            `
        );
        await fs.writeFile(path.join(tagDir, "fetch.sql"), "SELECT aliasName FROM Tags;");
        await fs.writeFile(path.join(tagDir, "update.sql"), "UPDATE Tags SET aliasName = $aliasName;");

        db = new SqliteDatabase(":memory:", undefined, { enableWALMode: false });
        await db.open();
        await db.exec("CREATE TABLE Tags (hops TEXT);");

        const prepareSpy = vi.spyOn(db, "prepare");

        const rewriteFunc = vi.fn(queryStrings => {
            const rewritten = structuredClone(queryStrings);

            for (const [name, query] of Object.entries(rewritten.tagQueries)) {
                rewritten.tagQueries[name] = query.replaceAll("aliasName", "hops");
            }

            return rewritten;
        });

        const loader = new QueryLoader(tempDir, spiedLogger, {
            db,
            rewriteQueryStrings: rewriteFunc
        });

        const [queries, status] = await loader.load();
        const sts = loader.queryList;

        expect(status).toBe(LoadStatus.successful);
        expect(loader.createQueries).toEqual([
            "CREATE TABLE Tags (aliasName TEXT);",
            "CREATE TABLE TagUsage (name TEXT);"
        ]);
        expect(rewriteFunc).toHaveBeenCalledWith({
            tagQueries: {
                fetch: "SELECT aliasName FROM Tags;",
                update: "UPDATE Tags SET aliasName = $aliasName;"
            }
        });
        expect(loader.queryStrings).toEqual({
            tagQueries: {
                fetch: "SELECT hops FROM Tags;",
                update: "UPDATE Tags SET hops = $hops;"
            }
        });
        expect(prepareSpy.mock.calls.map(call => call[0])).toEqual([
            "SELECT hops FROM Tags;",
            "UPDATE Tags SET hops = $hops;"
        ]);
        expect(queries.tagQueries.fetch).toBe(sts[0]);
        expect(queries.tagQueries.update).toBe(sts[1]);
        expect(sts).toHaveLength(2);
        expect(sts.every(st => !st.finalized)).toBe(true);

        await loader.deleteQueries();

        expect(sts.every(st => st.finalized)).toBe(true);
        expect(spiedLogger.debug).toHaveBeenCalledWith("Deleting queries...");
        expect(spiedLogger.debug).toHaveBeenCalledWith("Deleted 2 queries.");
        expect(loader.queries).toBeUndefined();
        expect(loader.queryStrings).toBeUndefined();
        expect(loader.createString).toBeUndefined();
        expect(loader.createQueries).toBeUndefined();
    });
});

describe("Merged Branch Coverage", () => {
    describe("QueryLoader branches", () => {
        test("returns failed loads immediately and exposes loading messages", async () => {
            const loader = new QueryLoader(".", null);
            const loadSpy = vi.spyOn(DirectoryLoader.prototype, "load").mockResolvedValue(LoadStatus.failed);

            await expect(loader.load()).resolves.toEqual([null, LoadStatus.failed]);
            expect(loader.getPluralName()).toBe("queries");
            expect(loader.getLoadingMessage()).toBe("Loading queries...");
            expect(loader.getLoadedMessage()).toBe("Loaded queries successfully.");

            loadSpy.mockRestore();
        });
    });
});
