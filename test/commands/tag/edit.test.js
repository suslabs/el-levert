import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    addAdmin,
    addTag,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    renderCommandContent
} from "../../helpers/commandHarness.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime();
    msg = createCommandMessage("%tag edit");
    await addTag(runtime, "alpha", "body", msg.author.id);
});

afterEach(async () => {
    await cleanupRuntime(runtime);
});

describe("tag edit command", () => {
    test("edits tags through the real tag manager", async () => {
        const command = getCommand(runtime, "tag");

        await expect(renderCommandContent(runtime, command, "edit alpha new body", { msg })).resolves.toContain(
            "Edited tag"
        );
        expect((await runtime.client.tagManager.fetch("alpha")).body).toBe("new body");
    });

    test("adds a warning for Discord-hosted media URLs", async () => {
        const command = getCommand(runtime, "tag"),
            url = "https://media.discordapp.net/attachments/1/2/file.png";

        await expect(renderCommandContent(runtime, command, `edit alpha ${url}`, { msg })).resolves.toBe(
            `:white_check_mark: Edited tag **alpha**.\n${command.attachmentWarning.render(true)}`
        );

        const attachMsg = createCommandMessage("%tag edit alpha", {
            author: msg.author,
            attachments: [{ url: "https://cdn.discordapp.com/attachments/1/2/image.png", contentType: "image/png" }]
        });

        vi.spyOn(runtime.client.tagManager, "downloadBody").mockResolvedValueOnce({
            body: "https://cdn.discordapp.com/attachments/1/2/image.png",
            isScript: false,
            isBinary: false,
            isFile: false
        });

        await expect(renderCommandContent(runtime, command, "edit alpha", { msg: attachMsg })).resolves.toBe(
            `:white_check_mark: Edited tag **alpha** using the attached image.\n${command.attachmentWarning.render(true)}`
        );
    });

    test("lets the bot owner edit tags from file paths, but treats paths literally for admins and regular users", async () => {
        const command = getCommand(runtime, "tag"),
            filePath = path.join(runtime.tempDir, "alpha.ts");

        await fs.writeFile(filePath, "const value: number = 1;\nreturn value;");

        const ownerMsg = createCommandMessage(`%tag edit alpha ${filePath}`, {
            author: {
                id: runtime.client.owner,
                username: "owner"
            }
        });

        const ownerRes = await renderCommandContent(runtime, command, `edit alpha ${filePath}`, { msg: ownerMsg });
        expect(ownerRes).toContain("Edited script tag");
        expect(ownerRes).toContain(command.localFileWarning.render(true));

        const alpha = await runtime.client.tagManager.fetch("alpha");

        expect(alpha.body).toBe("const value: number = 1;\nreturn value;");
        expect(alpha.getScriptType()).toBe("ivm");
        expect(alpha.getScriptLanguage()).toBe("ts");

        await addAdmin(runtime, msg.author.id);

        const adminRes = await renderCommandContent(runtime, command, `edit alpha ${filePath}`, { msg });
        expect(adminRes).toContain("Edited tag");
        expect(adminRes).not.toContain(command.localFileWarning.render(true));

        const alphaLiteral = await runtime.client.tagManager.fetch("alpha");
        expect(alphaLiteral.body).toBe(filePath);
        expect(alphaLiteral.getScriptType()).toBe("text");
    });
});
