import { once } from "node:events";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import yauzl from "yauzl";

import Util from "../../../src/util/Util.js";
import ArrayUtil from "../../../src/util/ArrayUtil.js";
import StreamUtil from "../../../src/util/misc/StreamUtil.js";

import {
    addTag,
    cleanupRuntime,
    createCommandRuntime,
    getCommand,
    executeCommand
} from "../../helpers/commandHarness.js";

let runtime;

async function extractDump(data, name) {
    const archive = await promisify(yauzl.fromBuffer)(data, { lazyEntries: true });

    try {
        expect(archive.entryCount).toBe(1);

        const pending = once(archive, "entry");
        archive.readEntry();

        const [entry] = await pending;
        expect(entry.fileName).toBe(name);

        const stream = await promisify(archive.openReadStream.bind(archive))(entry);
        return (await StreamUtil.read(stream)).toString();
    } finally {
        archive.close();
    }
}

beforeEach(async () => {
    runtime = await createCommandRuntime();
    await addTag(runtime, "alpha", "one");
    await addTag(runtime, "beta", "two");

    const secretTag = await addTag(runtime, "secret", "three");
    await runtime.client.tagManager.hide(secretTag);
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag dump command", () => {
    test("dumps the real tag set as attachments", async () => {
        const command = getCommand(runtime, "tag");

        const inlineOut = await executeCommand(command, "dump inline");
        expect(inlineOut.files).toHaveLength(1);
        const inlineContent = inlineOut.files[0].attachment.toString();
        expect(inlineContent).toContain("alpha,beta");
        expect(inlineContent).not.toContain("secret");

        const allOut = await executeCommand(command, "dump inline --all");
        expect(allOut.files).toHaveLength(1);
        const allContent = allOut.files[0].attachment.toString();
        expect(allContent).toContain("secret (hidden)");

        const aliasAllOut = await executeCommand(command, "all inline");
        expect(aliasAllOut.files).toHaveLength(1);
        const aliasAllContent = aliasAllOut.files[0].attachment.toString();
        expect(aliasAllContent).toContain("secret (hidden)");

        const fullOut = await runtime.client.replyDelivery.renderer.prepare(
            await executeCommand(command, "dump full 2")
        );
        expect(fullOut.files).toHaveLength(1);
        const fullContent = fullOut.files[0].attachment.toString();
        expect(fullContent).toContain("secret");

        const zeroIndentOut = await runtime.client.replyDelivery.renderer.prepare(
            await executeCommand(command, "dump full --all 0")
        );
        expect(zeroIndentOut.files).toHaveLength(1);
        const zeroIndentContent = zeroIndentOut.files[0].attachment.toString();
        expect(zeroIndentContent).toContain("secret");
        expect(zeroIndentContent).not.toContain("\n");
    });

    test("streams the same JSON for ordinary and binary tags", async () => {
        await addTag(runtime, "binary", Buffer.alloc(4100, 0xab), "user-1", { type: "binary" });
        await addTag(runtime, "unicode", "one\n😀 two");

        const command = getCommand(runtime, "tag"),
            renderer = runtime.client.replyDelivery.renderer;

        const data = await ArrayUtil.fromAsync(runtime.client.tagManager.fullDump(), tag => tag.getData());

        for (const spaces of [0, 2, 12]) {
            const reply = await executeCommand(command, `dump full ${spaces}`);
            const file = reply.files[0];
            expect(typeof file.attachment).toBe("function");

            const prepared = await renderer.prepare(reply);
            expect(prepared.files[0].attachment.toString()).toBe(JSON.stringify(data, undefined, spaces));
        }
    });

    test("releases the database transaction when the export reaches the upload limit", async () => {
        const command = getCommand(runtime, "tag"),
            renderer = runtime.client.replyDelivery.renderer;

        renderer.setLimits({ maxFileSize: 20 });

        const reply = await executeCommand(command, "dump full");
        const prepared = await renderer.prepare(reply);

        expect(prepared.content).toContain("Cannot send response over **20 B**");
        expect(runtime.client.tagManager.tag_db.db.pool.pool.borrowed).toBe(0);
        expect(await runtime.client.tagManager.fetch("alpha")).not.toBeNull();
    });

    test("compresses only exports above the uncompressed byte threshold", async () => {
        await addTag(runtime, "unicode", "é😀");

        const command = getCommand(runtime, "tag"),
            renderer = runtime.client.replyDelivery.renderer;

        const dumpClass = command.getSubcmd("dump").constructor.plainClass,
            threshold = dumpClass.zipThreshold;

        expect(threshold).toBe(10 * Util.dataBytes.megabyte);

        const tags = await ArrayUtil.fromAsync(runtime.client.tagManager.fullDump(), tag => tag.getData()),
            json = JSON.stringify(tags, undefined, 2);

        try {
            dumpClass.zipThreshold = Buffer.byteLength(json);

            const raw = await renderer.prepare(await executeCommand(command, "dump full 2"));
            expect(raw.files[0].name).toBe("tags.json");
            expect(raw.files[0].attachment.toString()).toBe(json);

            dumpClass.zipThreshold--;

            const zipped = await renderer.prepare(await executeCommand(command, "dump full 2"));
            expect(zipped.files[0].name).toBe("tags.zip");
            expect(await extractDump(zipped.files[0].attachment, "tags.json")).toBe(json);

            dumpClass.zipThreshold = 5;

            const names = await renderer.prepare(await executeCommand(command, "dump inline"));
            expect(names.files[0].name).toBe("tags.zip");
            expect(await extractDump(names.files[0].attachment, "tags.txt")).toBe("alpha,beta,unicode");

            renderer.setLimits({ maxFileSize: 1 });

            const limited = await renderer.prepare(await executeCommand(command, "dump full"));
            expect(limited.content).toContain("Cannot send response over **1 B**");
            expect(runtime.client.tagManager.tag_db.db.pool.pool.borrowed).toBe(0);
        } finally {
            dumpClass.zipThreshold = threshold;
        }
    });
});
