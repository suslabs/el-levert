import { afterEach, beforeEach, describe, expect, test } from "vitest";

import ArrayUtil from "../../../src/util/ArrayUtil.js";

import {
    addTag,
    cleanupRuntime,
    createCommandRuntime,
    getCommand,
    executeCommand
} from "../../helpers/commandHarness.js";

let runtime;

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
            expect(typeof file.attachment[Symbol.asyncIterator]).toBe("function");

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
});
