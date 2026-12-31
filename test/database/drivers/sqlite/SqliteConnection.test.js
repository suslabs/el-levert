import sqlite from "sqlite3";
import { describe, expect, test } from "vitest";

import SqliteConnection from "../../../../src/database/drivers/sqlite/SqliteConnection.js";

import DatabaseError from "../../../../src/errors/DatabaseError.js";

describe("SqliteConnection", () => {
    test("registers configured scalar functions when opening", async () => {
        const conn = new SqliteConnection({
            filename: ":memory:",
            mode: sqlite.OPEN_READWRITE | sqlite.OPEN_CREATE,
            customFunctions: new Map([
                ["double:1", { name: "double", callback: value => value * 2, argc: 1, deterministic: true }]
            ])
        });

        await expect(conn.open()).resolves.toBe(conn);

        try {
            expect(await conn.get("SELECT double(21) AS value;")).toMatchObject({ value: 42 });
        } finally {
            await conn.close();
        }
    });

    test("closes a newly opened handle when scalar function registration fails", async () => {
        const conn = new SqliteConnection({
            filename: ":memory:",
            mode: sqlite.OPEN_READWRITE | sqlite.OPEN_CREATE,
            customFunctions: new Map([
                ["double:1", { name: "double", callback: value => value * 2, argc: 1, deterministic: true }],
                ["invalid:0", { name: null, callback: () => 1, argc: 0, deterministic: true }]
            ])
        });

        await expect(conn.open()).rejects.toBeInstanceOf(DatabaseError);
        expect(conn.db).toBeNull();
        expect(conn._registeredFunctions.size).toBe(0);
    });

    test("passes positional parameters and binds statement context in each", async () => {
        const conn = new SqliteConnection({
            filename: ":memory:",
            mode: sqlite.OPEN_READWRITE | sqlite.OPEN_CREATE
        });

        await conn.open();

        try {
            await conn.exec("CREATE TABLE Items (id INTEGER, label TEXT);");
            await conn.run("INSERT INTO Items VALUES (1, 'a'), (2, 'b'), (3, 'c');");

            const seen = [];
            let hasStatementContext = false;

            const result = await conn.each(
                "SELECT id, label FROM Items WHERE id >= ? AND id <= ?;",
                2,
                3,
                function (err, row) {
                    expect(err).toBeNull();
                    hasStatementContext = this != null && typeof this.sql === "string";
                    seen.push(row);
                }
            );

            expect(result._data).toBe(2);
            expect(seen).toEqual([
                { id: 2, label: "b" },
                { id: 3, label: "c" }
            ]);
            expect(hasStatementContext).toBe(true);
        } finally {
            await conn.close();
        }
    });
});
