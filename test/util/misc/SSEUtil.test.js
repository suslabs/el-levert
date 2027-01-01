import { Readable } from "node:stream";

import { describe, expect, test } from "vitest";

import SSEUtil from "../../../src/util/misc/SSEUtil.js";

const streamOf = chunks => Readable.from(chunks.map(chunk => Buffer.from(chunk)));

async function collect(stream) {
    const events = [];

    for await (const event of SSEUtil.readEvents(stream)) {
        events.push(event);
    }

    return events;
}

describe("SSEUtil", () => {
    test("reads data events split across chunks and line endings", async () => {
        const events = await collect(
            streamOf(['data: {"a":', "1}\r\n\r\n: comment\n\ndata: x\ndata: y\n\n", "data: last"])
        );
        expect(events).toEqual(['{"a":1}', "x\ny", "last"]);
    });

    test("decodes multi-byte characters split between chunks", async () => {
        const bytes = Buffer.from("data: 1️⃣\n\n"),
            stream = Readable.from([bytes.subarray(0, 8), bytes.subarray(8)]);

        expect(await collect(stream)).toEqual(["1️⃣"]);
        expect(stream.destroyed).toBe(true);
    });

    test("aborts a stalled SSE stream via AbortSignal and destroys it", async () => {
        const stream = new Readable({ read() {} }),
            controller = new AbortController();

        const reading = (async () => {
            const events = [];

            for await (const event of SSEUtil.readEvents(stream, controller.signal)) {
                events.push(event);
            }

            return events;
        })();

        controller.abort(new DOMException("Timed out", "AbortError"));

        await expect(reading).rejects.toMatchObject({ name: "AbortError" });
        expect(stream.destroyed).toBe(true);
    });
});
