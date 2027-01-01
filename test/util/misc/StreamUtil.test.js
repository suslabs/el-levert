import { Readable } from "node:stream";

import { describe, expect, test } from "vitest";

import StreamUtil from "../../../src/util/misc/StreamUtil.js";

describe("StreamUtil", () => {
    test("reads bytes from buffer and string chunks", async () => {
        const stream = Readable.from([Buffer.from("a"), "é"]);

        expect((await StreamUtil.read(stream, 3)).toString()).toBe("aé");
        expect(stream.destroyed).toBe(true);
    });

    test("rejects oversized streams and destroys them", async () => {
        const stream = Readable.from([Buffer.from("ab"), Buffer.from("cd")]);

        await expect(StreamUtil.read(stream, 3)).rejects.toThrow("Stream exceeds maximum size");
        expect(stream.destroyed).toBe(true);
    });

    test("keeps existing buffer chunks when reading a bounded stream", async () => {
        const first = Buffer.from("ab");
        const second = Buffer.from("cd");
        const stream = Readable.from([first, second]);

        const { chunks, size } = await StreamUtil.readChunks(stream, 4);

        expect(chunks[0]).toBe(first);
        expect(chunks[1]).toBe(second);
        expect(size).toBe(4);
        expect(stream.destroyed).toBe(true);
    });

    test("aborts a stalled stream via AbortSignal and destroys it", async () => {
        const stream = new Readable({ read() {} }),
            controller = new AbortController();

        const pending = StreamUtil.read(stream, Infinity, controller.signal);
        controller.abort(new DOMException("Timed out", "AbortError"));

        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        expect(stream.destroyed).toBe(true);
    });
});
