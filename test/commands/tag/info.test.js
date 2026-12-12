import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
    addAdmin,
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true
    });
    await addAdmin(runtime);

    runtime.client.commandHandler.outCharLimit = 5000;
    msg = createCommandMessage("%tag info", {
        author: {
            id: "admin-user",
            username: "admin"
        }
    });
    await addTag(runtime, "alpha", "body", "user-1");
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag info command", () => {
    test("returns tag info in default mode as embed", async () => {
        const command = getCommand(runtime, "tag");
        const out = await renderCommandReply(runtime, command, "info alpha", { msg });

        expect(out.content).toContain("Tag info for **alpha**");
        expect(out.embeds).toHaveLength(1);
        const [embed] = out.embeds;
        expect(embed.title).toBeUndefined();
        expect(embed.description).toContain("**Owner**: name-user-1 (`user-1`)");
        expect(embed.description).toContain("**Uses**: 0");
        expect(embed.description).toContain("**Type**: text");
        expect(embed.description).toContain("**Version**: new");
        expect(embed.description).toContain("**Raw type**: 01");
        expect(embed.description).toMatch(/\*\*Registered\*\*: <t:\d+>/);
    });

    test("returns tag info in json mode", async () => {
        const command = getCommand(runtime, "tag");
        const out = await renderCommandContent(runtime, command, "info alpha json", { msg });

        expect(out).toContain("Tag info for **alpha**");
        expect(out).toContain('"name": "alpha"');
        expect(out).toContain('"uses": 0');
        expect(out).toContain('"rawType": 1');
    });

    test("returns tag info in raw mode", async () => {
        const command = getCommand(runtime, "tag");
        const out = await renderCommandContent(runtime, command, "info alpha raw", { msg });

        expect(out).toContain("Tag info for **alpha**");
        expect(out).toContain('"name": "alpha"');
        expect(out).toContain('"body": "body"');
    });

    test("rejects invalid info mode", async () => {
        const command = getCommand(runtime, "tag");
        const out = await renderCommandContent(runtime, command, "info alpha invalid_mode", { msg });

        expect(out).toContain("Invalid info mode: `invalid_mode`");
    });

    test("attaches tag_info.txt with plain text when default info overflows embed limit", async () => {
        const command = getCommand(runtime, "tag");
        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 10 });

        const out = await renderCommandReply(runtime, command, "info alpha", {
            msg,
            handler: runtime.client.commandHandler
        });

        expect(out.content).toContain("Tag info for **alpha**");
        expect(out.files).toHaveLength(1);
        expect(out.files[0].name).toBe("tag_info.txt");

        const content = out.files[0].attachment.toString();
        expect(content).toContain("Owner: name-user-1 (user-1)");
        expect(content).toContain("Uses: 0");
        expect(content).toContain("Type: text");
        expect(content).not.toContain("**");
        expect(content).not.toContain("`");
    });
});
