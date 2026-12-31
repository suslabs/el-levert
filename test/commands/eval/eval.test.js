import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import Util from "../../../src/util/Util.js";

import createHttpStubServer from "../../helpers/httpStubServer.js";
import { createDiscordUser } from "../../helpers/discordStubs.js";
import {
    addAdmin,
    cleanupRuntime,
    createCommandMessage,
    createCommandRuntime,
    getCommand,
    getButton,
    executeCommand,
    renderCommandContent,
    renderCommandReply
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction } from "../../helpers/discordStubs.js";

function createFetchGate() {
    let enter, release;

    const entered = new Promise(resolve => {
        enter = resolve;
    });
    const response = new Promise(resolve => {
        release = resolve;
    });

    return {
        entered,
        release: () => release(null),
        fetch: () => {
            enter();
            return response;
        }
    };
}

let runtime;

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadVMs: true,
        config: {
            enableEval: true,
            enableOtherLangs: false,
            enableVM2: false,
            timeLimit: Util.durationMillis.second
        }
    });
}, 30000);

afterEach(async () => {
    await cleanupRuntime(runtime);
}, 30000);

describe("eval command", () => {
    test("runs a script downloaded from a refreshed Discord attachment URL", async () => {
        const server = await createHttpStubServer({
            "/code.txt": () => ({ headers: { "content-type": "text/plain" }, body: "1 + 2" })
        });

        try {
            const url = "https://cdn.discordapp.com/attachments/1/2/code.txt?ex=00&is=00&hm=00";
            vi.spyOn(runtime.client.client.rest, "post").mockResolvedValue({
                refreshed_urls: [{ original: url, refreshed: `${server.url}/code.txt` }]
            });

            const command = getCommand(runtime, "eval");
            const result = await executeCommand(command, url, { msg: createCommandMessage(`%eval ${url}`) });

            expect(result).toEqual({ data: "3", options: { useConfigLimits: true } });
        } finally {
            vi.restoreAllMocks();
            await server.close();
        }
    });

    test("loads only the local eval path and runs scripts through real isolated-vm", async () => {
        const command = getCommand(runtime, "eval");

        expect(command.getSubcmd("langs")).not.toBeNull();
        expect(command.getSubcmd("c")).toBeNull();
        expect(command.getSubcmd("cpp")).toBeNull();
        expect(command.getSubcmd("py")).toBeNull();
        expect(command.getSubcmd("vm2")).toBeNull();

        await expect(
            renderCommandContent(runtime, command, "", { msg: createCommandMessage("%eval") })
        ).resolves.toContain("Can't eval an empty script");

        const out = await executeCommand(command, "```js\n1 + 1\n```", {
            msg: createCommandMessage("%eval ```js\\n1 + 1\\n```")
        });

        expect(out).toEqual({ data: "2", options: { useConfigLimits: true } });

        const tsOut = await executeCommand(command, "```ts\nconst n: number = 41;\nn + 1;\n```", {
            msg: createCommandMessage("%eval ```ts\nconst n: number = 41;\nn + 1;\n```")
        });

        expect(tsOut).toEqual({ data: "42", options: { useConfigLimits: true } });
    });

    test("passes raw and fenced scripts with command quotes and flag spellings unchanged to the VM", async () => {
        const command = getCommand(runtime, "eval");
        const script =
            '"tung tung tung tung tung tung tung tung tung tung tung tung tung tung tung tung tung tung tung tung".split(" ").length + 1';

        for (const [body, expected] of [
            [script, "21"],
            [`\`\`\`js\n${script}\n\`\`\``, "21"],
            ["/ --debug /.source", " --debug "]
        ]) {
            const msg = createCommandMessage(`%eval ${body}`);
            await expect(executeCommand(command, body, { msg })).resolves.toMatchObject({ data: expected });
        }

        await expect(executeCommand(command, "--debug=maybe 1 + 1")).rejects.toThrow("debug: Invalid boolean");
    });

    test("keeps a longer eval running after an overlapping eval finishes", async () => {
        const command = getCommand(runtime, "eval");
        const gates = {
            short: createFetchGate(),
            long: createFetchGate()
        };

        runtime.client.fetchMessage = (_, id) => gates[id].fetch();

        const run = name => {
            const script = `util.fetchMessage(null, "${name}"); "${name}"`;
            const msg = createCommandMessage(`%eval ${script}`, {
                id: `${name}-command`,
                author: createDiscordUser({ id: `${name}-user`, username: name })
            });

            return executeCommand(command, script, { msg });
        };

        const short = run("short");
        let long;

        try {
            await expect(Promise.race([gates.short.entered, short])).resolves.toBeUndefined();

            long = run("long");
            await expect(Promise.race([gates.long.entered, long])).resolves.toBeUndefined();

            gates.short.release();
            await expect(short).resolves.toMatchObject({ data: "short" });

            gates.long.release();
            await expect(long).resolves.toMatchObject({ data: "long" });
        } finally {
            gates.short.release();
            gates.long.release();
            await Promise.allSettled([short, long]);
        }
    });

    test("is absent when eval is disabled", async () => {
        await cleanupRuntime(runtime);
        runtime = await createCommandRuntime({
            loadVMs: false,
            config: {
                enableEval: false
            }
        });

        expect(runtime.client.commandManager.searchCommands("exec")).toBeNull();
    });
});

describe("Merged Branch Coverage", () => {
    let runtime;

    beforeEach(async () => {
        runtime = await createCommandRuntime({
            loadVMs: false,
            config: {
                enableEval: true,
                enableOtherLangs: true,
                enableVM2: true
            }
        });

        const TagVM = (await import("../../../src/vm/isolated-vm/TagVM.js")).default,
            TagVM2 = (await import("../../../src/vm/vm2/TagVM2.js")).default,
            ExternalVM = (await import("../../../src/vm/judge0/ExternalVM.js")).default;

        runtime.client.tagVM = new TagVM(true);
        runtime.client.tagVM2 = new TagVM2(true);
        runtime.client.externalVM = new ExternalVM();

        vi.spyOn(runtime.client.tagVM, "runScript").mockImplementation(async body => body);
        vi.spyOn(runtime.client.tagVM2, "runScript").mockImplementation(async body => `vm2:${body}`);
        vi.spyOn(runtime.client.externalVM, "runScript").mockResolvedValue([
            {
                stdout: "alpha",
                stderr: "beta"
            },
            3
        ]);
        const downloadBody = runtime.client.tagManager.downloadBody.bind(runtime.client.tagManager);
        runtime.client.tagManager.downloadBody = async (args, msg, type) => {
            if (Util.empty(msg.attachments)) {
                return await downloadBody(args, msg, type);
            }

            return { body: "from attachment" };
        };
    });

    afterEach(async () => {
        await cleanupRuntime(runtime);
    });

    describe("eval command branch coverage", () => {
        test("loads alternate language subcommands and handles attachment or VM failures", async () => {
            const command = getCommand(runtime, "eval");
            const attachmentMsg = createCommandMessage("%eval", {
                attachments: [
                    {
                        url: "https://example.com/code.js"
                    }
                ]
            });

            expect(command.getSubcmd("c")).not.toBeNull();
            expect(command.getSubcmd("cpp")).not.toBeNull();
            expect(command.getSubcmd("py")).not.toBeNull();
            expect(command.getSubcmd("vm2")).not.toBeNull();

            runtime.client.tagManager.downloadBody = async () => {
                const err = new Error("Too large");
                err.name = "TagError";
                throw err;
            };

            await expect(renderCommandContent(runtime, command, "", { msg: attachmentMsg })).resolves.toBe(
                ":warning: Too large."
            );

            runtime.client.tagManager.downloadBody = async () => {
                const err = new Error("download failed");
                err.stack = "download stack";
                throw err;
            };

            await expect(renderCommandReply(runtime, command, "", { msg: attachmentMsg })).resolves.toMatchObject({
                content: ":no_entry_sign: Downloading attachment failed:",
                embeds: expect.any(Array)
            });

            runtime.client.tagManager.downloadBody = async () => null;

            vi.spyOn(runtime.client.tagVM, "runScript").mockImplementation(async () => {
                const err = new Error("Stopped");
                err.name = "VMError";
                err.stack = "VMError: Stopped";
                throw err;
            });

            await expect(
                renderCommandReply(runtime, command, "```js\n1 + 1\n```", { msg: createCommandMessage("%eval") })
            ).resolves.toMatchObject({
                content: ":no_entry_sign: Encountered exception while executing script:",
                embeds: expect.any(Array)
            });
        });

        test("lets the bot owner load scripts from files without guessing for admins or regular users", async () => {
            const command = getCommand(runtime, "eval"),
                filePath = path.join(runtime.tempDir, "script.js");

            await fs.writeFile(filePath, "from file");
            await addAdmin(runtime, "admin-user");

            vi.spyOn(runtime.client.tagVM, "runScript").mockImplementation(async body => body);

            await expect(
                executeCommand(command, filePath, {
                    msg: createCommandMessage(`%eval ${filePath}`, {
                        author: {
                            id: runtime.client.owner,
                            username: "owner"
                        }
                    })
                })
            ).resolves.toEqual({ data: "from file", options: { useConfigLimits: true } });

            await expect(
                executeCommand(command, filePath, {
                    msg: createCommandMessage(`%eval ${filePath}`, {
                        author: {
                            id: "admin-user",
                            username: "admin"
                        }
                    })
                })
            ).resolves.toEqual({ data: filePath, options: { useConfigLimits: true } });

            await expect(
                executeCommand(command, "script.js", {
                    msg: createCommandMessage("%eval script.js", {
                        author: {
                            id: "user-1",
                            username: "alex"
                        }
                    })
                })
            ).resolves.toEqual({ data: "script.js", options: { useConfigLimits: true } });
        });

        test("opens InspectorLaunchView for eval --debug and runs on Start with ephemeral attach reply", async () => {
            await cleanupRuntime(runtime);
            runtime = await createCommandRuntime({
                loadVMs: false,
                loadHandlers: true,
                config: {
                    enableEval: true,
                    vmInspector: {
                        enable: true,
                        enableUser: true
                    }
                }
            });

            const TagVM = (await import("../../../src/vm/isolated-vm/TagVM.js")).default;
            runtime.client.tagVM = new TagVM(true);

            vi.spyOn(runtime.client.tagVM, "runScript").mockImplementation(async (_body, _values, options) => {
                expect(options.signal).toBeInstanceOf(AbortSignal);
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

                return "debug-result";
            });

            const command = getCommand(runtime, "eval");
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
            const msg = createCommandMessage("%eval --debug ```js\n1 + 1\n```", {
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

            await expect(
                executeCommand(command, "--debug ```js\n1 + 1\n```", { handler, msg })
            ).resolves.toBeUndefined();

            expect(msg.reply).toHaveBeenCalledTimes(1);
            expect(runtime.client.tagVM.runScript).not.toHaveBeenCalled();

            const startId = getButton(replyMsg, "start");
            const startClick = Object.assign(
                createDiscordInteraction(startId, { user: msg.author, message: replyMsg }),
                {
                    client: runtime.client.client,
                    id: "100000000000000041",
                    channelId: msg.channel.id,
                    channel: msg.channel,
                    guildId: msg.guildId,
                    guild: msg.guild,
                    member: null
                }
            );

            await expect(runtime.client.interactionHandler.execute(startClick)).resolves.toBe(true);

            expect(runtime.client.tagVM.runScript).toHaveBeenCalledOnce();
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
                content: "debug-result",
                embeds: [],
                attachments: [],
                components: []
            });
        });

        test("formats alternate eval outputs and vm2 execution branches", async () => {
            const command = getCommand(runtime, "eval");
            const cCommand = command.getSubcmd("c");
            const vm2Command = command.getSubcmd("vm2");
            const msg = createCommandMessage("%eval c");

            vi.spyOn(runtime.client.externalVM, "runScript").mockResolvedValue([
                {
                    compileOutput: "bad syntax"
                },
                6
            ]);

            await expect(
                renderCommandReply(runtime, cCommand, "```c\nint main(){}\n```", { msg })
            ).resolves.toMatchObject({
                content: ":no_entry_sign: Script compilation failed:",
                embeds: expect.any(Array)
            });

            vi.spyOn(runtime.client.externalVM, "runScript").mockImplementation(async () => {
                const err = new Error(JSON.stringify({ stderr: ["bad stream"], compile_output: "bad code" }));
                err.name = "VMError";
                err.ref = { status: 422, validation: true };
                throw err;
            });

            await expect(renderCommandContent(runtime, cCommand, "```c\nbad\n```", { msg })).resolves.toContain(
                "Bad stream\nBad code"
            );

            vi.spyOn(runtime.client.externalVM, "runScript").mockImplementation(async () => {
                const err = new Error("service unavailable");
                err.name = "VMError";
                err.ref = { status: 422, validation: true };
                throw err;
            });

            await expect(renderCommandContent(runtime, cCommand, "```c\nbad\n```", { msg })).resolves.toContain(
                "Unexpected token"
            );

            vi.spyOn(runtime.client.externalVM, "runScript").mockResolvedValue([{}, 13]);
            await expect(renderCommandContent(runtime, cCommand, "```c\nbad\n```", { msg })).resolves.toBe(
                ":no_entry_sign: Internal Error."
            );

            vi.spyOn(runtime.client.externalVM, "runScript").mockResolvedValue([
                {
                    stdout: "alpha",
                    stderr: "beta"
                },
                3
            ]);

            await expect(executeCommand(cCommand, "```c\nok\n```", { msg })).resolves.toContain("stderr:\nbeta");
            await expect(executeCommand(vm2Command, "```js\n2 + 2\n```", { msg })).resolves.toBe("vm2:2 + 2");
        });
    });
});
