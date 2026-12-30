import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand,
    getButton,
    addAdmin,
    addTag,
    executeCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction } from "../../helpers/discordStubs.js";
import Tag from "../../../src/structures/tag/Tag.js";
import ClientError from "../../../src/errors/ClientError.js";
import TagError from "../../../src/errors/TagError.js";

let runtime;
let msg;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true
    });
    msg = createCommandMessage("%tag", {
        author: {
            id: "user-1",
            username: "alex"
        }
    });
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
}, 30000);

describe("tag command", () => {
    test("runs through the real command and preview path", async () => {
        const command = getCommand(runtime, "tag");

        expect(
            await command.parseBase("ivm ```js\nreturn 1;\n```", createDiscordCommandContext(command, "", { msg }))
        ).toMatchObject({
            body: "return 1;",
            meta: {
                type: "ivm",
                language: "js"
            },
            err: null
        });

        await expect(renderCommandContent(runtime, command, "", { msg })).resolves.toContain(
            "add|alias|aliases|audit|audit_clear|chown"
        );
        await expect(renderCommandContent(runtime, command, "bad*", { msg })).resolves.toContain("must consist");

        await expect(renderCommandContent(runtime, command, "add alpha body one", { msg })).resolves.toContain(
            "Created tag **alpha**"
        );
        await expect(renderCommandContent(runtime, command, "add alpine body two", { msg })).resolves.toContain(
            "Created tag **alpine**"
        );

        await expect(executeCommand(command, "alpha", { msg })).resolves.toEqual({
            data: "body one",
            options: { useConfigLimits: true }
        });

        const missing = await renderCommandContent(runtime, command, "alpah", { msg });
        expect(missing).toContain("doesn't exist");
        expect(missing).toContain("Did you mean:");
    });

    test("handles binary and script tag creation and blocks binary execution", async () => {
        const command = getCommand(runtime, "tag");

        const scriptOut = await renderCommandContent(runtime, command, "add myscript ```js\nreturn 42;\n```", { msg });
        expect(scriptOut).toContain("Created script tag **myscript**");

        await runtime.client.tagManager.add("mybintag", new Uint8Array([1, 2, 3]), msg.author.id, { type: "binary" });

        const execOut = await renderCommandContent(runtime, command, "mybintag", { msg });
        expect(execOut).toContain("Tag **mybintag** is a binary tag.");

        const missing = await renderCommandContent(runtime, command, "mybinta", { msg });
        expect(missing).not.toContain("mybintag");
    });

    test("generates dynamic subcommand help filtered by permission level", async () => {
        const command = getCommand(runtime, "tag");

        const userHelp = await executeCommand(command, "-h", { msg });
        const userText = userHelp.embeds[0].data.description;

        expect(userText).toContain("**Subcommands:**");
        expect(userText).toContain("- **add** `<name> [body]`: Creates a new tag under your ownership.");
        expect(userText).not.toContain("**audit**");
        expect(userText).not.toContain("**audit\\_clear**");
        expect(userText).not.toContain("**info**");
        expect(userText).not.toContain("**set\\_type**");

        const modMsg = createCommandMessage("%tag", {
            author: {
                id: "mod-1",
                username: "moderator"
            }
        });
        await addAdmin(runtime, modMsg.author.id);

        const modHelp = await executeCommand(command, "-h", { msg: modMsg });
        const modText = modHelp.embeds[0].data.description;

        expect(modText).toContain("**audit** `[tag_name] [revision_id] [--options]` *(mod)*:");
        expect(modText).toContain("**set\\_type** `<name> <flag> [value]` *(mod)*:");
        expect(modText).not.toContain("**audit_clear**");
        expect(modText).not.toContain("**audit\\_clear**");
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;
    let command;
    let userMsg;
    let adminMsg;
    let guildMsg;

    async function run(args, msg = userMsg) {
        return await renderCommandContent(runtime, command, args, { msg });
    }

    async function render(args, msg = userMsg) {
        return await renderCommandReply(runtime, command, args, { msg });
    }

    beforeEach(async () => {
        runtime = await createCommandRuntime({
            loadVMs: false,
            loadHandlers: true
        });
        command = getCommand(runtime, "tag");

        await addAdmin(runtime);

        userMsg = createCommandMessage("%tag", {
            author: {
                id: "user-1",
                username: "alex"
            }
        });

        adminMsg = createCommandMessage("%tag", {
            author: {
                id: "admin-user",
                username: "admin"
            }
        });

        guildMsg = createCommandMessage("%tag", {
            author: {
                id: "user-1",
                username: "alex"
            },
            guild: {
                id: "guild-1"
            }
        });
    }, 30000);

    afterEach(async () => {
        vi.restoreAllMocks();
        await cleanupRuntime(runtime);
    }, 30000);

    describe("tag command branches", () => {
        test("covers parseBase text, empty, and attachment error branches", async () => {
            const ctx = createDiscordCommandContext(command, "", { msg });
            const empty = await command.parseBase("", ctx);
            expect(empty).toMatchObject({
                body: null,
                meta: null,
                attachment: false
            });
            expect(empty.err.render(true)).toBe(":warning: Tag body is empty.");

            expect(await command.parseBase("ivm ```js\nreturn 1;\n```", ctx)).toMatchObject({
                body: "return 1;",
                meta: {
                    type: "ivm",
                    language: "js"
                },
                attachment: false,
                err: null
            });

            expect(await command.parseBase("script ```js\nreturn 2;\n```", ctx)).toMatchObject({
                body: "return 2;",
                meta: {
                    type: "ivm",
                    language: "js"
                },
                attachment: false,
                err: null
            });

            expect(await command.parseBase("```ts\nconst x: number = 1;\n```", ctx)).toMatchObject({
                body: "const x: number = 1;",
                meta: {
                    type: "ivm",
                    language: "ts"
                },
                attachment: false,
                err: null
            });

            expect(await command.parseBase("vm2 ```typescript\nconst x: number = 1;\n```", ctx)).toMatchObject({
                body: "const x: number = 1;",
                meta: {
                    type: "vm2",
                    language: "ts"
                },
                attachment: false,
                err: null
            });

            expect(await command.parseBase("ts ```ts\nconst x: number = 1;\n```", ctx)).toMatchObject({
                body: "ts ```ts\nconst x: number = 1;\n```",
                meta: {},
                attachment: false,
                err: null
            });

            expect(await command.parseBase("script return 3;", ctx)).toMatchObject({
                body: "return 3;",
                meta: {
                    type: "ivm",
                    language: "js"
                },
                attachment: false,
                err: null
            });

            expect(await command.parseBase("https://cdn.discordapp.com/attachments/1/2/file.png", ctx)).toMatchObject({
                body: "https://cdn.discordapp.com/attachments/1/2/file.png",
                meta: {},
                attachment: true,
                err: null
            });

            const attachCtx = createDiscordCommandContext(command, "", {
                msg: createCommandMessage("%tag", {
                    attachments: new Map([["file", {}]])
                })
            });

            vi.spyOn(runtime.client.tagManager, "downloadBody").mockRejectedValueOnce(
                new TagError("Attachment rejected")
            );
            const rejected = await command.parseBase("ignored", attachCtx);
            expect(rejected.attachment).toBe(false);
            expect(rejected.err.render(true)).toBe(":warning: Attachment rejected.");

            const downloadErr = new Error("network");
            downloadErr.stack = "stack-trace";

            vi.spyOn(runtime.client.tagManager, "downloadBody").mockRejectedValueOnce(downloadErr);

            const failed = await command.parseBase("ignored", attachCtx);
            expect(failed.attachment).toBe(false);
            expect(runtime.client.replyDelivery.renderer.render(failed.err).content).toBe(
                ":no_entry_sign: Downloading attachment failed:"
            );

            vi.spyOn(runtime.client.tagManager, "downloadBody").mockResolvedValueOnce({
                body: "downloaded body",
                isScript: false,
                isFile: true
            });

            expect(await command.parseBase("ignored", attachCtx)).toMatchObject({
                body: "downloaded body",
                meta: {},
                attachment: false,
                attachedImage: false,
                err: null
            });
        });

        test("pulls body from reply message when body is empty", async () => {
            const replyMsg = createCommandMessage("```js\nreturn 42;\n```");

            const ctx = createDiscordCommandContext(command, "", {
                msg: createCommandMessage("%tag"),
                replyMsg
            });

            const parsed = await command.parseBase("", ctx);
            expect(parsed).toMatchObject({
                body: "return 42;",
                fromReply: true,
                attachment: false,
                attachedImage: false,
                err: null
            });
            expect(parsed.meta.type).toBe("ivm");

            const explicitTypeParsed = await command.parseBase("vm2", ctx);
            expect(explicitTypeParsed).toMatchObject({
                body: "return 42;",
                fromReply: true,
                attachment: false,
                attachedImage: false,
                err: null
            });
            expect(explicitTypeParsed.meta.type).toBe("vm2");
        });

        test("anchors onto reply message attachments when body is empty", async () => {
            const replyMsg = createCommandMessage("", {
                attachments: new Map([["file", { url: "https://example.com/file.png" }]])
            });

            const ctx = createDiscordCommandContext(command, "", {
                msg: createCommandMessage("%tag"),
                replyMsg
            });

            vi.spyOn(runtime.client.tagManager, "downloadBody").mockResolvedValueOnce({
                body: "https://example.com/file.png",
                isScript: false,
                isFile: false
            });

            const parsed = await command.parseBase("", ctx);
            expect(parsed).toMatchObject({
                body: "https://example.com/file.png",
                fromReply: true,
                attachment: true,
                attachedImage: true,
                err: null
            });
        });

        test("does not pull from reply message when body is provided", async () => {
            const replyMsg = createCommandMessage("reply text");

            const ctx = createDiscordCommandContext(command, "", {
                msg: createCommandMessage("%tag"),
                replyMsg
            });

            const parsed = await command.parseBase("command text", ctx);
            expect(parsed).toMatchObject({
                body: "command text",
                fromReply: false,
                err: null
            });
        });

        test("covers the main tag handler for missing tags, alias failures, execution failures, and preview branches", async () => {
            await addTag(runtime, "alpha", "body one");

            expect(await run("")).toContain("add|alias|aliases|audit|audit_clear|chown");
            expect(await run("bad*")).toContain("must consist");

            const missing = await run("alpah");
            expect(missing).toContain("doesn't exist");
            expect(missing).toContain("Did you mean:");

            const aliasTag = new Tag({ name: "loop", aliasName: "target" });

            vi.spyOn(runtime.client.tagManager, "fetch").mockResolvedValueOnce(aliasTag);
            vi.spyOn(runtime.client.tagManager, "fetchAlias").mockRejectedValueOnce(
                new TagError("Tag recursion detected", ["a", "b"])
            );
            expect(await run("loop")).toContain("Epic recursion fail");

            vi.spyOn(runtime.client.tagManager, "fetch").mockResolvedValueOnce(aliasTag);
            vi.spyOn(runtime.client.tagManager, "fetchAlias").mockRejectedValueOnce(
                new TagError("Hop not found", "missing")
            );
            expect(await run("loop")).toContain("Tag **missing** doesn't exist");

            vi.spyOn(runtime.client.tagManager, "fetch").mockResolvedValueOnce(aliasTag);
            vi.spyOn(runtime.client.tagManager, "fetchAlias").mockRejectedValueOnce(new TagError("Alias exploded"));
            expect(await run("loop")).toContain("Alias exploded");

            const alpha = await runtime.client.tagManager.fetch("alpha");

            vi.spyOn(runtime.client.tagManager, "execute").mockRejectedValueOnce(new TagError("Execution failed"));
            expect(await run("alpha")).toContain("Execution failed");

            vi.spyOn(runtime.client.tagManager, "execute").mockRejectedValueOnce(new ClientError("Sandbox refused"));
            expect(await run("alpha")).toContain("Can't execute script tag");

            vi.spyOn(runtime.client.tagManager, "execute").mockResolvedValueOnce("https://example.com/watch?v=1");
            vi.spyOn(runtime.client.previewHandler, "canPreview").mockReturnValueOnce(true);
            vi.spyOn(runtime.client.previewHandler, "generatePreview").mockResolvedValueOnce({
                description: "preview"
            });
            vi.spyOn(runtime.client.previewHandler, "removeLink").mockReturnValueOnce("");

            expect(await executeCommand(command, "alpha", { msg: userMsg })).toEqual({
                data: { embeds: [{ description: "preview" }] },
                options: { limitType: "none" }
            });

            vi.spyOn(runtime.client.tagManager, "fetch").mockResolvedValueOnce(alpha);
            vi.spyOn(runtime.client.tagManager, "execute").mockResolvedValueOnce("https://example.com/watch?v=2");
            vi.spyOn(runtime.client.previewHandler, "canPreview").mockReturnValueOnce(true);
            vi.spyOn(runtime.client.previewHandler, "generatePreview").mockRejectedValueOnce(
                new Error("Preview failed")
            );

            expect(await executeCommand(command, "alpha", { msg: userMsg })).toEqual({
                data: "https://example.com/watch?v=2",
                options: { limitType: "none" }
            });
        });

        test("opens InspectorLaunchView for ivm tag debug and rejects non-ivm tags without bumping usage", async () => {
            await cleanupRuntime(runtime);
            runtime = await createCommandRuntime({
                loadVMs: false,
                loadHandlers: true,
                config: {
                    vmInspector: {
                        enable: true,
                        enableUser: true
                    }
                }
            });

            const TagVM = (await import("../../../src/vm/isolated-vm/TagVM.js")).default;
            runtime.client.tagVM = new TagVM(true);

            command = getCommand(runtime, "tag");
            const textTag = await addTag(runtime, "texttag", "hello", "user-1", { type: "text" });
            await addTag(runtime, "bintag", new Uint8Array([1, 2, 3]), "user-1", { type: "binary" });
            await addTag(runtime, "vm2tag", "1 + 1", "user-1", { type: "vm2" });
            const ivmTag = await addTag(runtime, "ivmtag", "1 + 1", "user-1", { type: "ivm" });
            await runtime.client.tagManager.alias(null, textTag, "", { name: "textalias", owner: "user-1" });
            await runtime.client.tagManager.alias(null, ivmTag, "arg1", { name: "ivmalias", owner: "user-1" });

            const executeSpy = vi.spyOn(runtime.client.tagManager, "execute");

            for (const [target, expected] of [
                ["texttag", "text tag"],
                ["textalias", "text tag"],
                ["bintag", "binary tag"],
                ["vm2tag", "vm2 tag"],
                ["stream", "command tag"]
            ]) {
                const res = await renderCommandContent(runtime, command, `debug ${target}`, { msg });
                expect(res).toContain(expected);
            }

            expect(executeSpy).not.toHaveBeenCalled();
            expect(await runtime.client.tagManager.fetchUsage("texttag")).toBe(0);
            expect(await runtime.client.tagManager.fetchUsage("bintag")).toBe(0);
            expect(await runtime.client.tagManager.fetchUsage("vm2tag")).toBe(0);

            const edits = [];
            let replyMsg;
            const editSpy = vi.fn(async data => {
                edits.push(data);
                replyMsg = {
                    content: typeof data === "string" ? data : (data.content ?? ""),
                    embeds: data?.embeds ?? [],
                    components: data?.components ?? [],
                    delete: async () => undefined,
                    edit: editSpy,
                    id: "reply-1"
                };
                return replyMsg;
            });
            const debugMsg = createCommandMessage("%tag debug ivmalias", {
                author: {
                    id: "user-1",
                    username: "alex"
                },
                reply: vi.fn(async data => {
                    replyMsg = {
                        content: typeof data === "string" ? data : (data.content ?? ""),
                        embeds: data?.embeds ?? [],
                        components: data?.components ?? [],
                        delete: async () => undefined,
                        edit: editSpy,
                        id: "reply-1"
                    };
                    return replyMsg;
                })
            });
            const handler = runtime.client.commandHandler;

            executeSpy.mockImplementationOnce(async (tag, _args, _values, options) => {
                await options.onInspectorReady({
                    devtoolsUrl: "devtools://debug",
                    launchConfig: {
                        request: "attach",
                        type: "node",
                        websocketAddress: "ws://127.0.0.1:8080/uuid"
                    },
                    listUrl: "http://127.0.0.1:8080/uuid/json/list",
                    uuid: "uuid",
                    websocketUrl: "ws://127.0.0.1:8080/uuid"
                });

                return "debug-tag-result";
            });

            await expect(
                executeCommand(command, "debug ivmalias", { handler, msg: debugMsg })
            ).resolves.toBeUndefined();
            expect(executeSpy).not.toHaveBeenCalled();
            expect(await runtime.client.tagManager.fetchUsage("ivmalias")).toBe(0);

            const startId = getButton(replyMsg, "start");
            const startClick = Object.assign(
                createDiscordInteraction(startId, { user: debugMsg.author, message: replyMsg }),
                {
                    client: runtime.client.client,
                    id: "100000000000000042",
                    channelId: debugMsg.channel.id,
                    channel: debugMsg.channel,
                    guildId: debugMsg.guildId,
                    guild: debugMsg.guild,
                    member: null
                }
            );

            await expect(runtime.client.interactionHandler.execute(startClick)).resolves.toBe(true);

            expect(executeSpy).toHaveBeenCalledOnce();
            const [calledTag, , , calledOpts] = executeSpy.mock.calls[0];
            expect(calledTag.name).toBe("ivmalias");
            expect(calledTag._usageName).toBe("ivmalias");
            expect(calledOpts.signal).toBeInstanceOf(AbortSignal);

            expect(startClick.calls).toEqual([
                ["deferReply", { ephemeral: true }],
                [
                    "editReply",
                    expect.objectContaining({ content: expect.stringContaining("ws://127.0.0.1:8080/uuid") })
                ],
                ["editReply", expect.objectContaining({ content: expect.stringContaining("Attach link revoked") })]
            ]);
            expect(edits[0].components).toHaveLength(1);
            expect(edits[1]).toMatchObject({
                content: "debug-tag-result",
                embeds: [],
                attachments: [],
                components: []
            });
        });

        test("covers add and alias validation, ownership, success, and manager failures", async () => {
            expect(await run("add")).toContain("<name> [body]");
            expect(await run("add delete body")).toContain("is a __command__");
            expect(await run("add bad* body")).toContain("must consist");

            vi.spyOn(runtime.client.tagManager, "checkBody").mockReturnValueOnce([null, "Invalid tag body"]);
            expect(await run("add alpha body")).toContain("Invalid tag body");

            expect(await run("add alpha body")).toContain("Created tag **alpha**");
            expect(await run("add alpha body")).toContain("already exists");

            const addFromReplyMsg = createCommandMessage("%tag add fromrep", {
                replyMsg: createCommandMessage("replied body content")
            });
            expect(await run("add fromrep", addFromReplyMsg)).toContain(
                "Created tag **fromrep** from replied message."
            );

            const editFromReplyMsg = createCommandMessage("%tag edit fromrep", {
                replyMsg: createCommandMessage("new replied body content")
            });
            expect(await run("edit fromrep", editFromReplyMsg)).toContain(
                "Edited tag **fromrep** from replied message."
            );

            const addReplyImageMsg = createCommandMessage("%tag add repimg", {
                replyMsg: createCommandMessage("", {
                    attachments: [
                        { url: "https://cdn.discordapp.com/attachments/1/2/image.png", contentType: "image/png" }
                    ]
                })
            });

            vi.spyOn(runtime.client.tagManager, "downloadBody").mockResolvedValueOnce({
                body: "https://cdn.discordapp.com/attachments/1/2/image.png",
                isScript: false,
                isBinary: false,
                isFile: false
            });

            expect(await run("add repimg", addReplyImageMsg)).toContain(
                "Created tag **repimg** using the attached image from replied message."
            );

            vi.spyOn(runtime.client.tagManager, "add").mockRejectedValueOnce(new TagError("Create failed"));
            expect(await run("add beta body")).toContain("Create failed");

            const takenErr = new TagError("Tag already exists", {
                getOwner: () => Promise.resolve("not found")
            });

            vi.spyOn(runtime.client.tagManager, "add").mockRejectedValueOnce(takenErr);
            expect(await run("add gamma body")).toContain("tag owner not found");

            vi.spyOn(runtime.client.tagManager, "add").mockRejectedValueOnce(new Error("storage offline"));
            await expect(run("add delta body")).rejects.toThrow("storage offline");

            await addTag(runtime, "target", "payload");
            await addTag(runtime, "locked", "payload", "user-2");

            expect(await run("alias")).toContain("<name> <target_tag> [args]");
            expect(await run("alias add target")).toContain("is a __command__");
            expect(await run("alias aliasOnly")).toContain("Alias target must be specified");
            expect(await run("alias bad* target")).toContain("must consist");
            expect(await run("alias locked target")).toContain("only edit your own tags");
            expect(await run("alias fresh missing")).toContain("doesn't exist");
            expect(await run("alias fresh target extra args")).toContain("Created tag **fresh** and aliased");
            expect(await run("alias fresh target")).toContain(":white_check_mark: Aliased");

            vi.spyOn(runtime.client.tagManager, "alias").mockRejectedValueOnce(new TagError("Alias failed"));
            expect(await run("alias gamma target")).toContain("Alias failed");
        });

        test("covers chown, delete, edit, and rename ownership and failure branches", async () => {
            await addTag(runtime, "alpha", "body");
            await addTag(runtime, "locked", "body", "user-2");
            await addTag(runtime, "taken", "body", "user-2");

            expect(await run("chown")).toContain("<name> <new_owner>");
            expect(await run("chown add target")).toContain("is a __command__");
            expect(await run("chown alpha")).toContain("Invalid target user");

            runtime.client.findUsers = () => [];
            expect(await run("chown alpha ghost")).toContain("User `ghost` not found");

            runtime.client.findUsers = query => [
                {
                    id: `${query}-id`,
                    user: {
                        id: `${query}-id`,
                        username: query
                    }
                }
            ];

            expect(await run("chown missing alex")).toContain("doesn't exist");
            expect(await run("chown locked alex")).toContain("only edit your own tags");
            expect(await run("chown alpha alex")).toContain("Transferred tag **alpha**");

            await addTag(runtime, "owned", "body");
            vi.spyOn(runtime.client.tagManager, "chown").mockRejectedValueOnce(new TagError("Transfer failed"));
            expect(await run("chown owned alex")).toContain("Transfer failed");

            expect(await run("delete")).toContain("name");
            expect(await run("delete edit")).toContain("is a __command__");
            expect(await run("delete bad*")).toContain("must consist");
            expect(await run("delete missing")).toContain("doesn't exist");
            expect(await run("delete locked")).toContain("only delete your own tags");
            expect(await run("delete owned --skip")).toContain("Deleted tag **owned**");

            await addTag(runtime, "beta", "body");
            vi.spyOn(runtime.client.tagManager, "delete").mockRejectedValueOnce(new TagError("Delete failed"));
            expect(await run("delete beta --skip")).toContain("Delete failed");

            await addTag(runtime, "gamma", "body");
            expect(await run("edit")).toContain("<name> [new_body]");
            expect(await run("edit add value")).toContain("is a __command__");
            expect(await run("edit bad* value")).toContain("must consist");
            expect(await run("edit missing value")).toContain("doesn't exist");
            expect(await run("edit locked value")).toContain("only edit your own tags");

            vi.spyOn(runtime.client.tagManager, "checkBody").mockReturnValueOnce([null, "Invalid tag body"]);
            expect(await run("edit gamma value")).toContain("Invalid tag body");

            expect(await run("edit gamma new body")).toContain("Edited tag **gamma**");

            vi.spyOn(runtime.client.tagManager, "edit").mockRejectedValueOnce(new TagError("Edit failed"));
            expect(await run("edit gamma another body")).toContain("Edit failed");

            await addTag(runtime, "delta", "body");
            expect(await run("rename")).toContain("<name> <new_name>");
            expect(await run("rename add target")).toContain("is a __command__");
            expect(await run("rename bad* target")).toContain("must consist");
            expect(await run("rename delta")).toContain("Invalid tag name");
            expect(await run("rename missing omega")).toContain("doesn't exist");
            expect(await run("rename locked omega")).toContain("only rename your own tags");
            expect(await run("rename delta taken")).toContain("already exists");
            expect(await run("rename delta omega")).toContain("Renamed tag **delta** to **omega**");

            vi.spyOn(runtime.client.tagManager, "rename").mockRejectedValueOnce(new TagError("Rename failed"));
            expect(await run("rename omega sigma")).toContain("Rename failed");
        });

        test("covers info, raw, owner, and set_type output branches", async () => {
            await addTag(runtime, "alpha", "body");

            expect(await run("info", adminMsg)).toContain("name");
            expect(await run("info add", adminMsg)).toContain("is a __command__");
            expect(await run("info bad*", adminMsg)).toContain("must consist");
            expect(await run("info missing", adminMsg)).toContain("doesn't exist");

            const infoOut = await render("info alpha", adminMsg);
            expect(infoOut).toMatchObject({
                content: expect.stringContaining("Tag info for **alpha**")
            });

            runtime.client.replyDelivery.renderer.setLimits({ outCharLimit: 20 });

            try {
                const infoFile = await executeCommand(command, "info alpha raw", { msg: adminMsg });
                expect(infoFile.content.render(true)).toBe(":information_source: Tag info for **alpha**:");
                expect(infoFile.files).toHaveLength(1);
            } finally {
                runtime.client.replyDelivery.renderer.setLimits({ outCharLimit: 1900 });
            }

            expect(await run("raw")).toContain("name");
            expect(await run("raw add")).toContain("is a __command__");
            expect(await run("raw bad*")).toContain("must consist");
            expect(await run("raw missing")).toContain("doesn't exist");

            const rawOut = await render("raw alpha");
            expect(rawOut).toMatchObject({
                files: expect.any(Array)
            });

            expect(await run("owner")).toContain("name");
            expect(await run("owner add")).toContain("is a __command__");
            expect(await run("owner bad*")).toContain("must consist");
            expect(await run("owner missing")).toContain("doesn't exist");

            const tag = await runtime.client.tagManager.fetch("alpha");
            vi.spyOn(runtime.client.tagManager, "fetch").mockResolvedValueOnce(tag);
            vi.spyOn(tag, "getOwner").mockResolvedValueOnce(null).mockResolvedValueOnce(null);
            expect(await run("owner alpha", guildMsg)).toContain("Tag owner not found");

            vi.spyOn(runtime.client.tagManager, "fetch").mockResolvedValueOnce(tag);
            vi.spyOn(tag, "getOwner").mockResolvedValueOnce({
                user: {
                    username: "alex"
                },
                nickname: "ally"
            });
            expect(await run("owner alpha", guildMsg)).toContain("also known as **ally**");

            expect(await run("set_type alpha version new", adminMsg)).toContain("Updated tag **alpha**");

            vi.spyOn(runtime.client.tagManager, "updateProps").mockRejectedValueOnce(
                new TagError("Update props failed")
            );
            expect(await run("set_type alpha text", adminMsg)).toContain("Update props failed");
        });

        test("covers list, count, search, random, leaderboard, dump, and fullsearch branches", async () => {
            expect(await run("list")).toContain("You don't have any tags");

            runtime.client.findUsers = () => [];
            expect(await run("list ghost")).toContain("User `ghost` not found");
            expect(await run("count ghost")).toContain("User `ghost` not found");

            runtime.client.findUsers = query => [
                {
                    id: `${query}-id`,
                    user: {
                        id: `${query}-id`,
                        username: query
                    }
                }
            ];

            expect(await run("list ghost")).toContain("User `ghost` has **no** tags");

            vi.spyOn(runtime.client.tagManager, "list").mockResolvedValueOnce({
                totalCount: 2,
                items: [
                    {
                        format: () => "alpha"
                    },
                    {
                        format: () => "beta"
                    }
                ]
            });

            expect(await renderCommandReply(runtime, command, "list", { msg: userMsg })).toMatchObject({
                content: ":information_source: You have the following tags:"
            });

            await addTag(runtime, "alpha", "body");
            await addTag(runtime, "scripted", "return 1;", "user-1", { type: "ivm" });

            expect(await run("count me")).toContain("You have");
            expect(await run("count all")).toContain("There are");
            expect(await run("count new")).toContain("new tags");
            expect(await run("count script")).toContain("script tag");
            expect(await run("count alex")).toContain("User `alex` has");

            expect(await run("search")).toContain("<name> [limit|all]");
            expect(await run("search bad*")).toContain("must consist");
            expect(await run("search alpha nope")).toContain("Invalid number");

            vi.spyOn(runtime.client.tagManager, "search").mockResolvedValueOnce({
                results: [],
                totalCount: 0,
                other: {
                    oversized: false
                }
            });
            expect(await run("search alpha")).toContain("Found **no** similar tags");

            vi.spyOn(runtime.client.tagManager, "search").mockResolvedValueOnce({
                results: ["alpha", "alpine"],
                totalCount: 2,
                other: {
                    oversized: true
                }
            });
            expect(await run("search alpha 2")).toContain("Found **2+** similar tags");

            vi.spyOn(runtime.client.tagManager, "search").mockResolvedValueOnce({
                results: Array.from(
                    {
                        length: 41
                    },
                    (_, i) => `tag-${i}`
                ),
                totalCount: 41,
                other: {
                    oversized: false
                }
            });
            expect(await render("search alpha all")).toMatchObject({
                content: expect.stringContaining("Found **41** similar tags")
            });

            expect(await run("random")).toContain("prefix");
            expect(await run("random bad*")).toContain("must consist");

            vi.spyOn(runtime.client.tagManager, "random").mockResolvedValueOnce(null);
            expect(await run("random alp")).toContain("No** tags matching the prefix");

            vi.spyOn(runtime.client.tagManager, "random").mockResolvedValueOnce("alpha");
            const randomOut = await executeCommand(command, "random alp", { msg: userMsg });
            expect(randomOut).toEqual({ data: "body", options: { useConfigLimits: true } });

            expect(await run("leaderboard")).toContain("<count|size|uses|user>");
            expect(await run("leaderboard nope")).toContain("has **no** tags");
            expect(await run("leaderboard count nope")).toContain("Invalid limit");

            vi.spyOn(runtime.client.tagManager, "leaderboard").mockResolvedValueOnce({
                items: [],
                totalCount: 0
            });
            expect(await run("leaderboard count")).toContain("There are **no** tags registered");

            vi.spyOn(runtime.client.tagManager, "leaderboard").mockResolvedValueOnce({
                items: [
                    {
                        user: {
                            username: "alex"
                        },
                        count: 2
                    }
                ],
                totalCount: 1
            });

            expect(await renderCommandReply(runtime, command, "leaderboard count 1", { msg: userMsg })).toMatchObject({
                content: ":information_source: Tag count leaderboard:"
            });

            vi.spyOn(runtime.client.tagManager, "leaderboard").mockResolvedValueOnce({
                items: [
                    {
                        user: {
                            username: "alex"
                        },
                        quota: 1.5
                    }
                ],
                totalCount: 1
            });

            expect(await renderCommandReply(runtime, command, "leaderboard size 1", { msg: userMsg })).toMatchObject({
                content: ":information_source: Tag size leaderboard:"
            });

            vi.spyOn(runtime.client.tagManager, "leaderboard").mockResolvedValueOnce({
                items: [
                    {
                        name: "alpha",
                        count: 3,
                        exists: true
                    },
                    {
                        name: "beta",
                        count: 2,
                        exists: false
                    }
                ],
                totalCount: 2
            });

            expect(await renderCommandReply(runtime, command, "leaderboard usage 2", { msg: userMsg })).toMatchObject({
                content: ":information_source: Tag usage leaderboard:"
            });

            vi.spyOn(runtime.client.tagManager, "dump").mockResolvedValueOnce([]);
            expect(await run("dump")).toContain("There are **no** tags registered");

            vi.spyOn(runtime.client.tagManager, "count").mockResolvedValueOnce(1);
            expect(await run("dump full nope")).toContain("Invalid indentation");

            vi.spyOn(runtime.client.tagManager, "count").mockResolvedValueOnce(1);
            expect(await render("dump full 2")).toMatchObject({
                files: expect.any(Array)
            });

            vi.spyOn(runtime.client.tagManager, "dump").mockResolvedValueOnce(["alpha", "beta"]);
            expect(await render("dump inline")).toMatchObject({
                files: expect.any(Array)
            });

            expect(await run("fullsearch")).toContain("<query> [limit|all]");
            expect(await run("fullsearch alpha nope")).toContain("Invalid number");

            vi.spyOn(runtime.client.tagManager, "fullSearch").mockResolvedValueOnce({
                results: [],
                ranges: [],
                other: {
                    oversized: false
                }
            });
            expect(await run("fullsearch alpha all")).toContain("Found **no** similar tags");

            vi.spyOn(runtime.client.tagManager, "fullSearch").mockResolvedValueOnce({
                results: [
                    {
                        name: "alpha",
                        body: ""
                    }
                ],
                ranges: [[]],
                other: {
                    oversized: false
                }
            });

            expect(await render("fullsearch alpha all")).toMatchObject({
                content: expect.stringContaining("Found **1** matching tag")
            });

            vi.spyOn(runtime.client.tagManager, "fullSearch").mockResolvedValueOnce({
                results: Array.from(
                    {
                        length: 17
                    },
                    (_, i) => ({
                        name: `tag-${i}`,
                        body: "alpha beta gamma"
                    })
                ),
                ranges: Array.from(
                    {
                        length: 17
                    },
                    () => [0, 5]
                ),
                other: {
                    oversized: false
                }
            });

            expect(await render("fullsearch alpha all")).toMatchObject({
                content: expect.stringContaining("Found **17** matching tags")
            });

            vi.spyOn(runtime.client.tagManager, "fullSearch").mockResolvedValueOnce({
                results: Array.from(
                    {
                        length: 17
                    },
                    (_, i) => ({
                        name: `tag-extra-${i}`,
                        body: "alpha beta gamma"
                    })
                ),
                ranges: Array.from(
                    {
                        length: 17
                    },
                    () => [0, 5]
                ),
                other: {
                    oversized: true
                }
            });

            const out = await render("fullsearch alpha all");

            expect(out.content).toContain("Found **17+** matching tags");
            expect(out.files).toHaveLength(1);
        });

        test("checkOwner helper handles null tag, matching owner, mod, and forbidden users", async () => {
            const command = getCommand(runtime, "tag"),
                tag = await addTag(runtime, "checktag", "body", "user-1"),
                ctx = {
                    author: { id: "user-1" },
                    perm: 0
                };

            expect(await command.checkOwner(null, ctx, "edit")).toBeNull();
            expect(await command.checkOwner(tag, ctx, "edit")).toBeNull();

            const otherCtx = {
                author: { id: "user-2" },
                perm: 0
            };
            const err = await command.checkOwner(tag, otherCtx, "delete");
            expect(err.render(true)).toContain("You can only delete your own tags");

            const modCtx = {
                author: { id: "user-2" },
                perm: 10
            };
            expect(await command.checkOwner(tag, modCtx)).toBeNull();
        });
    });
});
