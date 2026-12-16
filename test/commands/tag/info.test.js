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

    runtime.client.replyDelivery.renderer.setLimits({ outCharLimit: 5000 });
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

    test("formats script bodies as escaped codeblocks with resolved language and non-empty args as inline code", async () => {
        const command = getCommand(runtime, "tag");

        await addTag(runtime, "js_script", "const s = '```close```';\nreturn s;", "user-1", {
            type: "ivm",
            language: "js"
        });
        const jsOut = await renderCommandReply(runtime, command, "info js_script", { msg });
        const jsDesc = jsOut.embeds[0].description;

        expect(jsDesc).toContain("**Body**:\n```js\nconst s = '``\u200b`close``\u200b`';\nreturn s;\n```");
        expect(jsDesc).toContain("**Args**: none");
        expect(jsDesc).toContain("**Language**: js");

        await addTag(runtime, "ts_script", "const x: number = 1;\nreturn x;", "user-1", {
            type: "ivm",
            language: "ts"
        });
        const tsOut = await renderCommandReply(runtime, command, "info ts_script", { msg });
        expect(tsOut.embeds[0].description).toContain("**Body**:\n```ts\nconst x: number = 1;\nreturn x;\n```");
        expect(tsOut.embeds[0].description).toContain("**Language**: ts");

        await runtime.client.tagManager.alias(null, await runtime.client.tagManager.fetch("ts_script"), "foo *bar*", {
            name: "ts_alias",
            owner: "user-1"
        });
        const aliasOut = await renderCommandReply(runtime, command, "info ts_alias", { msg });
        expect(aliasOut.embeds[0].description).toContain("**Args**: `foo *bar*`");

        const noLangTag = await runtime.client.tagManager.add("no_lang_script", "return '```plain```';", "user-1", {
            type: "ivm"
        });
        expect(noLangTag.getCodeBlockLanguage()).toBe("js");

        const originalFetch = runtime.client.tagManager.fetch.bind(runtime.client.tagManager);
        noLangTag.getCodeBlockLanguage = () => undefined;
        noLangTag.getScriptLanguage = () => undefined;
        const originalGetInfo = noLangTag.getInfo.bind(noLangTag);
        noLangTag.getInfo = async raw => ({ ...(await originalGetInfo(raw)), language: undefined });
        runtime.client.tagManager.fetch = async name => (name === "no_lang_script" ? noLangTag : originalFetch(name));

        try {
            const noneOut = await renderCommandReply(runtime, command, "info no_lang_script", { msg });
            expect(noneOut.embeds[0].description).toContain("**Body**:\n```\nreturn '``\u200b`plain``\u200b`';\n```");
            expect(noneOut.embeds[0].description).toContain("**Language**: none");
        } finally {
            runtime.client.tagManager.fetch = originalFetch;
        }

        runtime.client.replyDelivery.renderer.setLimits({ embedCharLimit: 10 });
        const overflowOut = await renderCommandReply(runtime, command, "info ts_script", {
            msg,
            handler: runtime.client.commandHandler
        });
        const overflowText = overflowOut.files[0].attachment.toString();
        expect(overflowText).toContain("Body:\nconst x: number = 1;\nreturn x;");
        expect(overflowText).not.toContain("```");
    });
});
