import { Writable } from "node:stream";

import { expect, test } from "vitest";

import Table from "../../../src/structures/text/table/Table.js";
import TableStream from "../../../src/structures/text/table/TableStream.js";

test("streams fixed geometry across batches and waits for backpressure", async () => {
    const data = [];
    const writable = new Writable({
        highWaterMark: 1,
        write(chunk, enc, cb) {
            setImmediate(() => {
                data.push(chunk.toString());
                cb();
            });
        }
    });

    const options = {
        columns: [{ width: 4, align: "decimal", decimalAnchor: 2 }, { width: 6 }],
        header: [["A", "B"]],
        footer: [[{ value: "Totals", colSpan: 2 }]],
        caption: "Caption",
        notes: ["Note"],
        horizontalRules: "all",
        borderAppearance: { foreground: "cyan" }
    };

    const first = [[{ value: "1.5", rowSpan: 2 }, "one"], ["two"]],
        last = [["10", "Three"]];

    const stream = TableStream.open(writable, { ...options, format: "ansi" });
    const a = stream.writeRows(first);
    const b = stream.writeRows(last);
    last[0][1] = "changed";

    const end = stream.finish();
    expect(stream.finish()).toBe(end);
    await expect(stream.writeRows([["late"]])).rejects.toThrow("finished");
    await Promise.all([a, b, end]);

    const expected = new Table([...first, ["10", "Three"]], options).render("ansi") + "\n";
    expect(data.join("")).toBe(expected);
    expect(writable.writableEnded).toBe(false);
    expect(writable.listenerCount("error")).toBe(0);
    expect(writable.listenerCount("drain")).toBe(0);
    writable.end();
});

test("rejects a malformed batch before emitting and accepts a corrected batch", async () => {
    const data = [];
    const writable = new Writable({
        write(chunk, enc, cb) {
            data.push(chunk.toString());
            cb();
        }
    });

    const stream = TableStream.open(writable, {
        columns: [{ width: 3 }],
        overflow: "error",
        header: [["H"]]
    });

    await expect(stream.writeRows([["ok"], ["too long"]])).rejects.toThrow("column width");
    await expect(stream.writeRows([[{ value: "x", rowSpan: 2 }]])).rejects.toThrow("Unfinished");
    expect(data).toEqual([]);
    await stream.writeRows([["ok"]]);
    await stream.finish();
    expect(data.join("")).toBe(
        new Table([["ok"]], {
            columns: [{ width: 3 }],
            overflow: "error",
            header: [["H"]]
        }).render() + "\n"
    );
    writable.end();
});

test("propagates sink failure to current and queued work and removes its listeners", async () => {
    const sinkError = new Error("sink failed");
    const writable = new Writable({
        write(chunk, enc, cb) {
            setImmediate(() => cb(sinkError));
        }
    });

    const stream = TableStream.open(writable, { columns: [{ width: 3 }] });
    const first = stream.writeRows([["ok"]]);
    const second = stream.writeRows([["two"]]);
    const end = stream.finish();

    const results = await Promise.allSettled([first, second, end]);
    expect(results).toEqual(Array(3).fill({ status: "rejected", reason: sinkError }));
    await expect(stream.writeRows([["no"]])).rejects.toBe(sinkError);
    expect(writable.listenerCount("error")).toBe(0);
    expect(writable.listenerCount("close")).toBe(0);
    expect(writable.listenerCount("drain")).toBe(0);
});

test("finishes a header and footer with no body and rejects premature closure", async () => {
    const data = [];
    const writable = new Writable({
        write(chunk, enc, cb) {
            data.push(chunk.toString());
            cb();
        }
    });
    const options = { columns: [{ width: 3 }], header: [["A"]], footer: [["B"]] };
    const empty = TableStream.open(writable, options);
    await empty.finish();
    expect(data.join("")).toBe(new Table([], options).render() + "\n");
    writable.end();

    const failing = new Writable({
        write() {
            this.destroy();
        }
    });
    const stream = TableStream.open(failing, options);
    await expect(stream.writeRows([["x"]])).rejects.toThrow("closed");
    await expect(stream.finish()).rejects.toThrow("closed");
    expect(failing.listenerCount("error")).toBe(0);
});
