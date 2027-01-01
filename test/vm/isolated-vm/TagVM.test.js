import dns from "node:dns";
import net from "node:net";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import "../../../setupGlobals.js";

import { VMErrors } from "../../../src/vm/isolated-vm/VMErrors.js";
import InspectorModes from "../../../src/vm/isolated-vm/inspector/InspectorModes.js";

import Util from "../../../src/util/Util.js";

import VMError from "../../../src/errors/VMError.js";

import { createDiscordChannel, createDiscordMessage, createDiscordUser } from "../../helpers/discordStubs.js";
import { addTag } from "../../helpers/commandHarness.js";
import createProtocolClient from "../../helpers/inspectorHarness.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";

function startInspectedRun(vm, name, script) {
    let publish;
    let release;

    const info = new Promise(resolve => {
        publish = resolve;
    });

    const attached = new Promise(resolve => {
        release = resolve;
    });

    const result = vm.runScript(
        script,
        { msg: createDiscordMessage(name, { author: createDiscordUser({ id: `${name}-user` }) }) },
        {
            enableInspector: true,
            inspectorTitle: name,
            onInspectorReady(session) {
                publish(session);
                return attached;
            }
        }
    );

    return { result, ready: Promise.race([info, result]), release };
}

describe("TagVM", () => {
    let runtime;
    let vm;

    beforeEach(async () => {
        runtime = await createRuntime({
            loadManagers: true,
            config: {
                features: {
                    eval: true,
                    vmInspector: false
                },
                vm: {
                    memLimit: 64,
                    timeLimit: 50
                }
            }
        });

        vm = runtime.client.tagVM;
    }, 20000);

    afterEach(async () => {
        await cleanupRuntime(runtime);
        runtime = null;
        vm = null;
    }, 20000);

    test("executes real scripts through isolated-vm and constructs real eval contexts", async () => {
        const msg = createDiscordMessage("hello");

        await expect(vm.runScript("1 + 1", { msg })).resolves.toBe("2");
        await expect(vm.runScript("util.env", { msg })).resolves.toBe(`Test Bot ${runtime.client.version}`);
        await expect(vm.runScript("const value: number = 2; value + 1", { msg }, { language: "ts" })).resolves.toBe(
            "3"
        );
        await expect(vm.runScript("({ alpha: 1, beta: [2, 3] })", { msg })).resolves.toBe('{"alpha":1,"beta":[2,3]}');

        const guildMsg = createDiscordMessage("hello", {
            guildId: "guild-1"
        });

        await expect(
            vm.runScript("msg.author.guildId === msg.guildId && msg.author.displayName === 'alex'", { msg: guildMsg })
        ).resolves.toBe("true");

        const inspectorOptions = vm._getInspectorOptions({}, {}, null);
        const context = vm._createContext({ memLimit: vm.memLimit, timeLimit: vm.timeLimit }, inspectorOptions);

        await context.getIsolate({
            msg: createDiscordMessage("hello")
        });

        expect(context.memLimit).toBe(64);
        expect(context.timeLimit).toBe(50);
        expect(context.enableInspector).toBe(false);
        await expect(context.runScript("vm.timeRemaining() >= 0")).resolves.toEqual([true, null]);
        await expect(context.vmObjects.set("msg", Object, [{}])).rejects.toThrow("Object msg already exists");
        expect(() => context.vmObjects.delete("missing")).toThrow("Object missing not found");
        expect(context.vmObjects.delete("missing", false)).toBeNull();

        vm._disposeContext(context, null);

        const uninitialized = vm._createContext({ memLimit: vm.memLimit, timeLimit: vm.timeLimit }, inspectorOptions);
        expect(() => vm._disposeContext(uninitialized, null)).not.toThrow();
    });

    test("uses the real reply path", async () => {
        const msg = createDiscordMessage("hello");

        await expect(vm.runScript('msg.reply("hello from vm")', { msg })).resolves.toMatchObject({
            content: "hello from vm"
        });
    });

    test("logs reply data using hex formatting for binary attachments when debug is enabled", async () => {
        const msg = createDiscordMessage("hello");

        const debugSpy = vi.spyOn(runtime.client.logger, "debug"),
            isDebugSpy = vi.spyOn(runtime.client.logger, "isDebugEnabled").mockReturnValue(true);

        const script = 'msg.reply({ content: "", file: { data: [137, 80, 78, 71, 0, 1], name: "image.png" } })';

        const res = await vm.runScript(script, { msg });
        expect(res.files).toHaveLength(1);
        expect(res.files[0].name).toBe("image.png");

        const replyLogCall = debugSpy.mock.calls.find(call => call[0]?.startsWith("Returning reply data:"));
        expect(replyLogCall).toBeDefined();
        expect(replyLogCall[0]).toContain("image.png");
        expect(replyLogCall[0]).toContain("89504e470001");
        expect(replyLogCall[0]).not.toContain('"type":"Buffer"');

        isDebugSpy.mockRestore();
        debugSpy.mockRestore();
    });

    test("bridges util tag helpers through the vm with real tag data", async () => {
        const msg = createDiscordMessage("hello");

        await addTag(runtime, "plain", "alpha body", "user-1", { type: "text" });
        await addTag(runtime, "scripted", "tag.name + ':' + (tag.args ?? '')", "user-1", { type: "ivm" });
        await addTag(runtime, "scripted_undefined", "String(tag.args === undefined)", "user-1", { type: "ivm" });
        await addTag(
            runtime,
            "scripted_timer",
            "new Promise(resolve => setTimeout(() => resolve(tag.name + ':' + (tag.args ?? '')), 5))",
            "user-1",
            { type: "ivm" }
        );

        const alias = await runtime.client.tagManager.fetch("plain");
        await runtime.client.tagManager.alias(null, alias, "bound", {
            name: "plain_alias",
            owner: "user-1"
        });

        await expect(vm.runScript("(async () => (await util.fetchTag('plain')).body)()", { msg })).resolves.toBe(
            "alpha body"
        );

        await expect(vm.runScript("(async () => (await util.fetchTag('scripted')).type)()", { msg })).resolves.toBe(
            "3"
        );

        await expect(
            vm.runScript(
                "(async () => (await util.fetchTag('plain_alias')).name + ':' + (await util.fetchTag('plain_alias')).body)()",
                { msg }
            )
        ).resolves.toBe("plain:alpha body");

        await expect(
            vm.runScript(
                "(async () => (await util.fetchTag('plain_alias', true)).name + ':' + (await util.fetchTag('plain_alias', true)).body)()",
                { msg }
            )
        ).resolves.toBe("plain_alias:alpha body");

        await expect(
            vm.runScript(
                "(async () => (await util.fetchTag('plain_alias', { aliasOriginal: true })).name + ':' + (await util.fetchTag('plain_alias', { aliasOriginal: true })).body)()",
                { msg }
            )
        ).resolves.toBe("plain_alias:alpha body");

        await expect(
            vm.runScript("(async () => (await util.dumpTags(true)).find(tag => tag.name === 'scripted').type)()", {
                msg
            })
        ).resolves.toBe("3");

        await expect(vm.runScript("util.executeTag('plain')", { msg })).resolves.toBe("alpha body");

        await expect(vm.runScript("util.executeTag('scripted', ['left', 'right'])", { msg })).resolves.toBe(
            "scripted:left right"
        );

        await expect(vm.runScript("util.executeTagSafe('scripted_timer', ['left', 'right'])", { msg })).resolves.toBe(
            "scripted_timer:left right"
        );

        await expect(vm.runScript("util.executeTag('scripted_undefined')", { msg })).resolves.toBe("true");

        await expect(vm.runScript("util.executeTag('missing')", { msg })).rejects.toThrow("Tag missing doesn't exist");
    });

    test("passes the calling context to nested tags", async () => {
        const msg = createDiscordMessage("hello");

        await addTag(runtime, "inner", "'inner'", "user-1", { type: "ivm" });

        const stacks = [];
        const push = vm._pushContext.bind(vm);

        vi.spyOn(vm, "_pushContext").mockImplementation(context => {
            push(context);
            stacks.push({
                parent: context.parent,
                contexts: [...vm._contextStack.get(context.rootContext)],
                logContent: context.logContent
            });
        });

        await expect(
            vm.runScript("(async () => await util.executeTagSafe('inner'))()", { msg }, { logContent: false })
        ).resolves.toBe("inner");

        const [root, nested] = stacks;
        expect(root.parent).toBeUndefined();
        expect(nested.parent).toBe(root.contexts[0]);
        expect(nested.contexts).toHaveLength(2);
        expect(nested.contexts[0]).toBe(root.contexts[0]);
        expect(root.logContent).toBe(false);
        expect(nested.logContent).toBe(false);
        expect(vm._contextStack.has(root.contexts[0])).toBe(false);
    });

    test("bridges util message and user helpers through the vm", async () => {
        const msg = createDiscordMessage("hello");

        runtime.client.fetchMessage = async channelId =>
            channelId !== "missing-default"
                ? createDiscordMessage("fetched body", {
                      id: "fetched-1",
                      channel: createDiscordChannel({
                          id: channelId,
                          messages: {
                              cache: {
                                  last: () => [{ id: "fetched-1" }, { id: "prev-1" }]
                              }
                          }
                      }),
                      author: createDiscordUser({
                          id: "author-1",
                          username: "fetched-user"
                      })
                  })
                : null;

        runtime.client.fetchMessages = async channelId => {
            if (channelId === "return-null") {
                return null;
            }

            return [
                createDiscordMessage("fallback-1", {
                    id: "fallback-1",
                    channel: createDiscordChannel({
                        id: channelId,
                        messages: {
                            cache: {
                                last: () => [{ id: "fallback-1" }, { id: "fallback-0" }]
                            }
                        }
                    })
                }),
                createDiscordMessage("fallback-2", {
                    id: "fallback-2",
                    channel: createDiscordChannel({
                        id: channelId,
                        messages: {
                            cache: {
                                last: () => [{ id: "fallback-2" }, { id: "fallback-1" }]
                            }
                        }
                    })
                })
            ];
        };

        runtime.client.fetchUser = async id =>
            createDiscordUser({
                id,
                username: `user-${id}`,
                globalName: `global-${id}`
            });

        const guild = { id: "shared", members: { cache: new Map() } };
        const user = createDiscordUser({ id: "alpha-1", username: "user-alpha" });
        guild.members.cache.set(user.id, {
            id: user.id,
            user,
            guild,
            nickname: "nick-alpha",
            displayName: "display-alpha",
            _roles: ["role-1"]
        });
        runtime.client.client.guilds.cache.set(guild.id, guild);

        await expect(
            vm.runScript(
                "(async () => (await util.fetchMessage('user-1', 'fallback-default', 'channel-hit', 'msg-1')).content)()",
                { msg }
            )
        ).resolves.toBe("fetched body");

        await expect(
            vm.runScript(
                "(async () => (await util.fetchMessage('user-1', 'fallback-default', null, 'msg-1')).content)()",
                { msg }
            )
        ).resolves.toBe("fetched body");

        runtime.client.fetchMessage = async () => null;

        await expect(
            vm.runScript(
                "(async () => (await util.fetchMessage('user-1', 'fallback-default', null, 'msg-1')) === null)()",
                { msg }
            )
        ).resolves.toBe("true");

        await expect(
            vm.runScript(
                "(async () => (await util.fetchMessages('user-1', 'fallback-default', 'missing-channel', {})).map(msg => msg.content).join(','))()",
                { msg }
            )
        ).resolves.toBe("fallback-1,fallback-2");

        await expect(
            vm.runScript("(async () => (await util.findUserById('abc')).globalName)()", { msg })
        ).resolves.toBe("global-abc");

        runtime.client.fetchUser = async () => null;

        await expect(
            vm.runScript("(async () => (await util.findUserById('missing')) === null)()", { msg })
        ).resolves.toBe("true");

        await expect(
            vm.runScript(
                "(async () => (await util.findUsers('alpha'))[0].displayName + ':' + (await util.findUsers('alpha'))[0].roles[0])()",
                { msg }
            )
        ).resolves.toBe("display-alpha:role-1");

        runtime.client.client.guilds.cache.clear();
        runtime.client.userManager.observe(user);
        await runtime.client.userManager.flush();

        const search = expression => vm.runScript(`(async () => ${expression})()`, { msg });
        await expect(search("(await util.findUsers('alpha'))[0].username")).resolves.toBe("user-alpha");
        await expect(search("(await util.findUsers('alpha', { onlyMembers: true })).length")).resolves.toBe("0");
        await expect(search("(await util.findUsers('alpha', { live: true })).length")).resolves.toBe("0");
        await expect(search("(await util.findUserById('alpha-1', { live: false })).username")).resolves.toBe(
            "user-alpha"
        );
    });

    test("sanitizes malformed http request config through the real vm helper path", async () => {
        const msg = createDiscordMessage("hello"),
            lookupSpy = vi.spyOn(dns, "lookup"),
            originalConnect = net.Socket.prototype.connect,
            socketConnectSpy = vi.spyOn(net.Socket.prototype, "connect");

        lookupSpy.mockImplementation((hostname, options, callback) => {
            if (hostname === "safe.com") {
                process.nextTick(() => {
                    if (options.all) {
                        callback(null, [{ address: "9.9.9.9", family: 4 }]);
                    } else {
                        callback(null, "9.9.9.9", 4);
                    }
                });
            } else {
                process.nextTick(() => {
                    callback(new Error("Not found"));
                });
            }
        });

        socketConnectSpy.mockImplementation(function (options, cb) {
            const result = originalConnect.call(this, options, cb);
            setTimeout(() => {
                this.destroy(new Error("Connection allowed"));
            }, 5);
            return result;
        });

        try {
            await expect(
                vm.runScript(
                    `(async () => (await http.request({
                        url: "http://safe.com/a/",
                        method: true,
                        headers: true,
                        params: true,
                        data: {},
                        auth: true,
                        responseType: true,
                        responseEncoding: true,
                        proxy: true,
                        decompress: "yes",
                        maxRedirects: "lots",
                        validateStatus: true,
                        errorType: "value"
                    })).error.message)()`,
                    { msg }
                )
            ).resolves.toContain("Connection allowed");
        } finally {
            lookupSpy.mockRestore();
            socketConnectSpy.mockRestore();
        }
    });

    test("preserves legacy http -1 error semantics without leaking host internals or node frames", async () => {
        const msg = createDiscordMessage("hello");

        let uncaughtErr;

        try {
            await vm.runScript('http.request("http://127.0.0.1")', { msg });
        } catch (err) {
            uncaughtErr = err;
        }

        expect(uncaughtErr).toBeDefined();
        expect(uncaughtErr.message).toBe("Request failed with status code -1");
        expect(uncaughtErr.stack).not.toContain("FakeHTTP.js");
        expect(uncaughtErr.stack).not.toContain("VMUtil.js");
        expect(uncaughtErr.stack).not.toContain("file:///");
        expect(uncaughtErr.stack).not.toContain("node:internal");
        expect(uncaughtErr.stack).toContain("(<evaluated script>)");
        expect(uncaughtErr.stack).toContain("(<isolated-vm boundary>)");

        const caughtInGuest = await vm.runScript(
            '(() => { try { http.request("http://127.0.0.1"); } catch (e) { return JSON.stringify({ msg: e.message, stack: e.stack }); } })()',
            { msg }
        );
        const parsed = JSON.parse(caughtInGuest);

        expect(parsed.msg).toBe("Request failed with status code -1");
        expect(parsed.stack).not.toContain("FakeHTTP.js");
        expect(parsed.stack).not.toContain("VMUtil.js");
        expect(parsed.stack).not.toContain("file:///");
        expect(parsed.stack).not.toContain("node:internal");
        expect(parsed.stack).not.toContain("(<isolated-vm boundary>)");
        expect(parsed.stack).toContain("(<evaluated script>)");

        const { FakeHTTP } = await import("../../../src/vm/isolated-vm/classes/FakeHTTP.js"),
            originalAdapter = FakeHTTP.client.defaults.adapter;

        FakeHTTP.client.defaults.adapter = async reqConfig => {
            const err = new Error("Server failed");
            err.response = {
                status: 500,
                statusText: "Internal Server Error",
                headers: {},
                data: null
            };
            err.config = reqConfig;
            throw err;
        };

        let statusErr;

        try {
            await vm.runScript('http.request("http://example.com")', { msg });
        } catch (err) {
            statusErr = err;
        } finally {
            FakeHTTP.client.defaults.adapter = originalAdapter;
        }

        expect(statusErr).toBeDefined();
        expect(statusErr.message).toBe("Request failed with status code 500");
        expect(statusErr.stack).not.toContain("file:///");
        expect(statusErr.stack).not.toContain("node:internal");

        FakeHTTP.client.defaults.adapter = reqConfig =>
            new Promise((_, reject) => {
                setTimeout(() => {
                    const err = new Error("timeout of 20ms exceeded");
                    err.code = "ECONNABORTED";
                    err.config = reqConfig;
                    reject(err);
                }, 20);
            });

        let httpTimeoutErr;

        try {
            await vm.runScript('http.request({ url: "http://example.com", timeout: 20 })', { msg });
        } catch (err) {
            httpTimeoutErr = err;
        } finally {
            FakeHTTP.client.defaults.adapter = originalAdapter;
        }

        expect(httpTimeoutErr).toBeDefined();
        expect(httpTimeoutErr.message).toBe("Request failed with status code -1");
        expect(httpTimeoutErr.stack).not.toContain("file:///");
        expect(httpTimeoutErr.stack).not.toContain("node:internal");
        expect(httpTimeoutErr.stack).toContain("(<evaluated script>)");
    });

    test("passes text files through the real reply path without encoding the payload", async () => {
        const { default: TextAttachment } = await import("../../../src/client/reply/TextAttachment.js");
        const text = vm._processReply(JSON.stringify({ file: { data: "π😀", name: "reply.txt" } }));
        expect(text.file).toBeUndefined();

        const sent = await runtime.client.replyDelivery.sendTo({ send: payload => payload }, text);
        const [file] = sent.files;
        expect(file.name).toBe("reply.txt");
        expect(file.attachment).toBeInstanceOf(TextAttachment);
        expect(file.attachment).toBe(text.files[0].attachment);
        expect(file.attachment.toString()).toBe("π😀");
    });

    test("processes reply payloads and mapped VM error branches directly", async () => {
        expect(
            vm._processReply(
                JSON.stringify({
                    file: {
                        data: {
                            0: 65,
                            1: 66
                        },
                        name: "out.txt"
                    },
                    content: "ok"
                })
            )
        ).toMatchObject({
            content: "ok",
            files: expect.any(Array)
        });

        expect(vm._processReply('{"content":"plain"}')).toEqual({
            content: "plain"
        });

        expect(() =>
            vm._handleScriptError({
                name: "VMError",
                message: "broken"
            })
        ).toThrow("broken");

        const { VMErrors: runtimeVMErrors } = await import("../../../src/vm/isolated-vm/VMErrors.js");

        expect(
            vm._handleScriptError({
                name: runtimeVMErrors.custom.exit,
                message: JSON.stringify("done")
            })
        ).toEqual(["done", "exit"]);

        expect(() =>
            vm._handleScriptError({
                name: "OtherError",
                message: "unknown"
            })
        ).toThrow("unknown");

        expect(() =>
            vm._handleScriptError({
                name: "OtherError",
                message: VMErrors.timeout.in
            })
        ).toThrow(new VMError(VMErrors.timeout.out).message);
    });

    test("rewrites stack trace on script compilation error to avoid leaking host stack", async () => {
        const msg = createDiscordMessage("hello");

        let thrownErr;

        try {
            await vm.runScript("function(", { msg });
        } catch (err) {
            thrownErr = err;
        }

        expect(thrownErr).toBeDefined();
        expect(thrownErr.name).toBe("SyntaxError");
        expect(thrownErr.stack).not.toContain("EvalContext._compileScript");
        expect(thrownErr.stack).not.toContain("TagVM.runScript");
    });

    test("rewrites stack trace on script timeout to avoid leaking host stack", async () => {
        const msg = createDiscordMessage("hello");

        let thrownErr;

        try {
            await vm.runScript("while(true) {}", { msg });
        } catch (err) {
            thrownErr = err;
        }

        expect(thrownErr).toBeDefined();
        expect(thrownErr.name).toBe("VMError");
        expect(thrownErr.message).toBe("Script execution timed out");
        expect(thrownErr.stack).toBe("VMError: Script execution timed out");
        expect(thrownErr.stack).not.toContain("TagVM._handleScriptError");
        expect(thrownErr.stack).not.toContain("TagVM.runScript");
    });
});

describe("TagVM inspector sessions", () => {
    let runtime;
    let vm;

    async function setup(mode) {
        runtime = await createRuntime({
            config: {
                features: {
                    vmInspector: true,
                    userVmInspector: mode === InspectorModes.user
                },
                vm: {
                    memLimit: 64,
                    timeLimit: 5 * Util.durationMillis.second,
                    inspector: {
                        connectTimeout: Util.durationMillis.second,
                        userConnectTimeout: Util.durationMillis.second
                    }
                }
            }
        });

        vm = runtime.client.tagVM;
    }

    afterEach(async () => {
        await cleanupRuntime(runtime);
        runtime = null;
        vm = null;
    }, 20000);

    test("releases a user inspector session when isolate setup fails", async () => {
        await setup(InspectorModes.user);
        vm.memLimit = 1;

        const msg = createDiscordMessage("hello");
        const onInspectorReady = vi.fn();
        const run = () => vm.runScript("1", { msg }, { enableInspector: true, onInspectorReady });

        await expect(run()).rejects.toThrow("memoryLimit");
        await expect(run()).rejects.toThrow("memoryLimit");
        expect(onInspectorReady).not.toHaveBeenCalled();
    }, 20000);

    test("routes concurrent user inspectors to their own runs", async () => {
        await setup(InspectorModes.user);
        await addTag(runtime, "inspected-inner", "msg.content", "user-1", { type: "ivm" });

        const first = startInspectedRun(vm, "first", "util.executeTagSafe('inspected-inner')");
        const second = startInspectedRun(vm, "second", "msg.content");
        const clients = [];

        try {
            const [infoA, infoB] = await Promise.all([first.ready, second.ready]);
            expect(infoA.uuid).not.toBe(infoB.uuid);

            const sessions = vm._inspectorServer._sessions;
            const rootA = sessions.get(infoA.uuid)._getContext();
            const rootB = sessions.get(infoB.uuid)._getContext();
            expect(vm._contextStack.get(rootA)).toEqual([rootA]);
            expect(vm._contextStack.get(rootB)).toEqual([rootB]);

            const clientA = createProtocolClient(infoA.websocketUrl);
            const clientB = createProtocolClient(infoB.websocketUrl);
            clients.push(clientA, clientB);

            await Promise.all([clientA.open(), clientB.open()]);
            await Promise.all([clientA.enableDebugger(true), clientB.enableDebugger(true)]);
            await expect(clientA.evaluate("msg.content")).resolves.toBe("first");
            await expect(clientB.evaluate("msg.content")).resolves.toBe("second");

            first.release();
            await expect(first.result).resolves.toBe("first");
            expect(vm._contextStack.has(rootA)).toBe(false);
            expect(vm._contextStack.get(rootB)).toEqual([rootB]);

            const res = await fetch(infoB.listUrl);
            expect(res.status).toBe(404);

            second.release();
            await expect(second.result).resolves.toBe("second");
            expect(vm._contextStack.has(rootB)).toBe(false);
        } finally {
            first.release();
            second.release();

            for (const client of clients) {
                client.close();
            }

            await Promise.allSettled([first.result, second.result]);
        }
    }, 20000);

    test("keeps the single console debugger attached when an older run finishes", async () => {
        await setup(InspectorModes.console);

        const server = vm._inspectorServer;
        const session = server.getConsoleSession();
        const disconnect = vi.spyOn(session, "_disconnectInspector");
        const info = server.getSessionInfo(session);

        let releaseFirst;
        let releaseSecond;
        const firstFetch = new Promise(resolve => {
            releaseFirst = () => resolve(null);
        });
        const secondFetch = new Promise(resolve => {
            releaseSecond = () => resolve(null);
        });
        const fetchMessage = vi.fn((_, id) => (id === "first" ? firstFetch : secondFetch));
        runtime.client.fetchMessage = fetchMessage;

        const run = name => {
            const msg = createDiscordMessage(name, { author: createDiscordUser({ id: `${name}-user` }) });
            return vm.runScript(`util.fetchMessage(null, "${name}"); msg.content`, { msg });
        };

        const first = run("first");
        let second;
        let client;

        try {
            await vi.waitFor(() => expect(session._inspectorContexts).toHaveLength(1));

            client = createProtocolClient(info.websocketUrl);
            await client.open();
            await expect(client.evaluate("msg.content")).resolves.toBe("first");
            await vi.waitFor(() =>
                expect(fetchMessage).toHaveBeenCalledWith(
                    expect.anything(),
                    "first",
                    expect.objectContaining({ user_id: "first-user" })
                )
            );

            const rootA = session._getContext();
            second = run("second");
            await vi.waitFor(() =>
                expect(fetchMessage).toHaveBeenCalledWith(
                    expect.anything(),
                    "second",
                    expect.objectContaining({ user_id: "second-user" })
                )
            );

            const rootB = session._getContext();
            expect(vm._contextStack.get(rootA)).toEqual([rootA]);
            expect(vm._contextStack.get(rootB)).toEqual([rootB]);
            expect(server.getConsoleSession()).toBe(session);
            const disconnections = disconnect.mock.calls.length;

            releaseFirst();
            await expect(first).resolves.toBe("first");

            expect(disconnect).toHaveBeenCalledTimes(disconnections);
            expect(session.inspectorConnected).toBe(true);
            expect(vm._contextStack.has(rootA)).toBe(false);
            expect(vm._contextStack.get(rootB)).toEqual([rootB]);

            releaseSecond();
            await expect(second).resolves.toBe("second");
            expect(vm._contextStack.has(rootB)).toBe(false);
        } finally {
            releaseFirst();
            releaseSecond();
            client?.close();
            await Promise.allSettled([first, second]);
        }
    }, 20000);

    test("proceeds into nested tags after first debugger disconnects without rearming wait", async () => {
        await setup(InspectorModes.user);
        await addTag(runtime, "nested-after-close", "msg.content", "user-1", { type: "ivm" });

        const run = startInspectedRun(vm, "once", "util.executeTagSafe('nested-after-close')");
        let client;

        try {
            const info = await run.ready;
            client = createProtocolClient(info.websocketUrl);
            await client.open();
            await client.enableDebugger();

            const closed = new Promise(resolve => {
                setTimeout(resolve, 40);
            });
            client.close();
            await closed;

            run.release();
            await expect(run.result).resolves.toBe("once");
        } finally {
            run.release();
            client?.close();
            await Promise.allSettled([run.result]);
        }
    }, 20000);

    test("aborts a nested user inspector paused on debugger without reattaching parent or leaking state", async () => {
        await setup(InspectorModes.user);
        await addTag(runtime, "paused-child", "debugger; 'done'", "user-1", { type: "ivm" });

        const { WebSocket } = await import("ws"),
            aborter = new AbortController(),
            reason = new DOMException("terminated", "AbortError"),
            msg = createDiscordMessage("outer", { author: createDiscordUser({ id: "pause-user" }) });

        let readyInfo, releaseReady, pauseResolve;

        const readyPromise = new Promise(resolve => {
                readyInfo = resolve;
            }),
            allowContinue = new Promise(resolve => {
                releaseReady = resolve;
            }),
            pausedPromise = new Promise(resolve => {
                pauseResolve = resolve;
            });

        const runPromise = vm.runScript(
            "util.executeTagSafe('paused-child')",
            { msg },
            {
                enableInspector: true,
                signal: aborter.signal,
                onInspectorReady(info) {
                    readyInfo(info);
                    return allowContinue;
                }
            }
        );

        let socket;

        try {
            const info = await Promise.race([readyPromise, runPromise]);
            const session = vm._inspectorServer._sessions.get(info.uuid),
                root = session._getContext(),
                rootConnectSpy = vi.spyOn(root.inspector, "onConnection");

            socket = new WebSocket(info.websocketUrl);
            await new Promise((resolve, reject) => {
                socket.once("open", resolve);
                socket.once("error", reject);
            });

            let enabledResolve;
            const enabledPromise = new Promise(resolve => {
                enabledResolve = resolve;
            });

            socket.on("message", raw => {
                const packet = JSON.parse(raw.toString("utf8"));

                if (packet.id === 1) {
                    enabledResolve();
                } else if (packet.method === "Debugger.paused") {
                    pauseResolve(packet);
                }
            });

            socket.send(JSON.stringify({ id: 1, method: "Debugger.enable" }));
            await enabledPromise;
            releaseReady();

            await pausedPromise;
            const connectsBeforeAbort = rootConnectSpy.mock.calls.length;

            aborter.abort(reason);
            await expect(runPromise).rejects.toBe(reason);

            expect(rootConnectSpy).toHaveBeenCalledTimes(connectsBeforeAbort);
            expect(vm._inspectorServer._sessions.size).toBe(0);
            expect(vm._inspectorServer._sessionUsers.size).toBe(0);
            expect(vm._contextStack.has(root)).toBe(false);
            expect(session._ticketTimer).toBeNull();
            expect(session._actionTimeoutId).toBeNull();

            await expect(vm.runScript("2 + 2", { msg })).resolves.toBe("4");
        } finally {
            releaseReady?.();
            socket?.close();
            await Promise.allSettled([runPromise]);
        }
    }, 20000);

    test("revokes ticket and cleans up slot when aborted during waitForAttach", async () => {
        await setup(InspectorModes.user);

        const aborter = new AbortController(),
            reason = new DOMException("cancelled while waiting", "AbortError"),
            msg = createDiscordMessage("wait", { author: createDiscordUser({ id: "wait-user" }) });

        let readyInfo;

        const readyPromise = new Promise(resolve => {
            readyInfo = resolve;
        });

        const runPromise = vm.runScript(
            "1 + 1",
            { msg },
            {
                enableInspector: true,
                signal: aborter.signal,
                onInspectorReady: info => readyInfo(info)
            }
        );

        const info = await Promise.race([readyPromise, runPromise]);
        aborter.abort(reason);

        await expect(runPromise).rejects.toBe(reason);
        expect((await fetch(info.listUrl)).status).toBe(404);
        expect(vm._inspectorServer._sessions.size).toBe(0);
        expect(vm._inspectorServer._sessionUsers.size).toBe(0);
    }, 20000);

    test("fails compile errors before opening a ticket or invoking onInspectorReady", async () => {
        await setup(InspectorModes.user);

        const onInspectorReady = vi.fn(),
            msg = createDiscordMessage("compile-fail", { author: createDiscordUser({ id: "compile-user" }) });

        await expect(
            vm.runScript(
                "debugger;\nreturn 1 + 1;",
                { msg },
                {
                    enableInspector: true,
                    onInspectorReady
                }
            )
        ).rejects.toThrow("Illegal return statement");

        expect(onInspectorReady).not.toHaveBeenCalled();
        expect(vm._inspectorServer._sessions.size).toBe(0);
        expect(vm._inspectorServer._sessionUsers.size).toBe(0);
    }, 20000);

    test("pauses short scripts on line-1 debugger even when Debugger.enable follows a delayed handshake", async () => {
        await setup(InspectorModes.user);

        const { WebSocket } = await import("ws"),
            msg = createDiscordMessage("short", { author: createDiscordUser({ id: "short-user" }) });

        let readyInfo;
        const readyPromise = new Promise(resolve => {
            readyInfo = resolve;
        });

        const runPromise = vm.runScript(
            "1 + 1;",
            { msg },
            {
                enableInspector: true,
                onInspectorReady: info => readyInfo(info)
            }
        );

        let socket;

        try {
            const info = await Promise.race([readyPromise, runPromise]);
            socket = new WebSocket(info.websocketUrl);

            await new Promise((resolve, reject) => {
                socket.once("open", resolve);
                socket.once("error", reject);
            });

            // Simulate a client that performs an extra request before sending Debugger.enable.
            await new Promise(resolve => setTimeout(resolve, 60));

            let pauseResolve;
            const pausedPromise = new Promise(resolve => {
                pauseResolve = resolve;
            });

            socket.on("message", raw => {
                const packet = JSON.parse(raw.toString("utf8"));

                if (packet.method === "Debugger.paused") {
                    pauseResolve(packet);
                }
            });

            socket.send(JSON.stringify({ id: 1, method: "Debugger.enable" }));
            await pausedPromise;

            socket.send(JSON.stringify({ id: 2, method: "Debugger.resume" }));
            await expect(runPromise).resolves.toBe("2");
        } finally {
            socket?.close();
            await Promise.allSettled([runPromise]);
        }
    }, 20000);
});

describe("TagVM unlimited timeLimit", () => {
    let runtime;
    let vm;

    beforeEach(async () => {
        runtime = await createRuntime({
            loadManagers: true,
            config: {
                features: {
                    eval: true,
                    vmInspector: false
                },
                vm: {
                    memLimit: 64,
                    timeLimit: -1
                }
            }
        });

        vm = runtime.client.tagVM;
    }, 20000);

    afterEach(async () => {
        await cleanupRuntime(runtime);
        runtime = null;
        vm = null;
    }, 20000);

    test("supports util.delay when timeLimit is disabled and cleans up aborted delays", async () => {
        const msg = createDiscordMessage("hello");

        await expect(vm.runScript('(util.delay(15), "done")', { msg })).resolves.toBe("done");
        await expect(vm.runScript("util.delay(Infinity)", { msg })).rejects.toThrow("Delay must be a finite number");

        const { default: FakeUtil } = await import("../../../src/vm/isolated-vm/classes/FakeUtil.js"),
            { default: EvalContext } = await import("../../../src/vm/isolated-vm/context/EvalContext.js"),
            aborter = new AbortController();

        const makeDelayContext = (timeRemaining, signal = new AbortController().signal) => {
            const ctx = new EvalContext({ signal });
            vi.spyOn(ctx, "timeRemaining", "get").mockReturnValue(timeRemaining);
            return ctx;
        };

        const pendingDelay = FakeUtil.delay(makeDelayContext(NaN, aborter.signal), 60000);

        aborter.abort();
        await expect(pendingDelay).rejects.toThrow(VMErrors.timeout.out);

        await expect(FakeUtil.delay(makeDelayContext(10), 500)).rejects.toThrow(VMErrors.timeout.out);
        expect(() => FakeUtil.delay(makeDelayContext(0), 500)).toThrow(VMErrors.timeout.out);
    });

    test("aborts running scripts via options.signal through EvalContext and disposes context state", async () => {
        const msg = createDiscordMessage("hello"),
            reason = new DOMException("answer now", "AbortError"),
            delayAborter = new AbortController(),
            loopAborter = new AbortController();

        const delayRun = vm.runScript(
            "(async () => { await util.delay(60000); })()",
            { msg },
            { signal: delayAborter.signal }
        );
        setTimeout(() => delayAborter.abort(reason), 25);

        await expect(delayRun).rejects.toBe(reason);

        const loopRun = vm.runScript("while (true) {}", { msg }, { signal: loopAborter.signal });
        setTimeout(() => loopAborter.abort(reason), 25);

        await expect(loopRun).rejects.toBe(reason);
        await expect(vm.runScript("1 + 1", { msg })).resolves.toBe("2");
    });

    test("propagates direct EvalContext.abort to child contexts without marking them disposed", async () => {
        const { default: EvalContext } = await import("../../../src/vm/isolated-vm/context/EvalContext.js"),
            reason = new DOMException("stopped", "AbortError"),
            parent = new EvalContext({ memLimit: 64, timeLimit: 5000 }),
            child = new EvalContext({ memLimit: 64, timeLimit: 5000, parent });

        parent.abort(reason);

        expect(parent.aborted).toBe(true);
        expect(parent.disposed).toBe(false);
        expect(parent.abortSignal.reason).toBe(reason);

        expect(child.aborted).toBe(true);
        expect(child.disposed).toBe(false);
        expect(child.abortSignal.reason).toBe(reason);

        parent.dispose();

        expect(parent.disposed).toBe(true);
        expect(child.disposed).toBe(true);
    });

    test("prevents nested executeTagSafe from resetting root HTTP quota, enforces depth/time, and handles unload", async () => {
        const msg = createDiscordMessage("hello");
        const { FakeHTTP, initFakeAxios, resetFakeAxios } =
            await import("../../../src/vm/isolated-vm/classes/FakeHTTP.js");

        resetFakeAxios();
        initFakeAxios({
            allowLocalhostRequests: true,
            maxRequests: 1,
            rateLimitWindow: 5000
        });

        await addTag(runtime, "noop_child", "'ok'", "user-1", { type: "ivm" });

        try {
            await expect(
                vm.runScript(
                    `
                    (async () => {
                        await http.request({ url: "http://127.0.0.1", errorType: "value" });
                        await util.executeTagSafe("noop_child");
                        await http.request({ url: "http://127.0.0.1", errorType: "value" });
                    })()
                `,
                    { msg }
                )
            ).rejects.toThrow("HTTP request rate limit exceeded");
        } finally {
            resetFakeAxios();
            initFakeAxios(vm.vmHttp, vm._requestAuth);
        }

        expect(FakeHTTP.client).not.toBeNull();

        const origDepth = vm.constructor.maxContextDepth;
        vm.constructor.maxContextDepth = 1;
        await addTag(runtime, "depth_a", "util.executeTagSafe('noop_child')", "user-1", { type: "ivm" });

        try {
            await expect(vm.runScript("util.executeTagSafe('depth_a')", { msg })).rejects.toThrow(
                "Maximum nested tag execution depth exceeded"
            );
        } finally {
            vm.constructor.maxContextDepth = origDepth;
        }

        const origTimeLimit = vm.timeLimit;
        vm.timeLimit = 200;
        await addTag(runtime, "child_time", "vm.timeRemaining()", "user-1", { type: "ivm" });

        try {
            const remaining = await vm.runScript("util.delay(80); util.executeTagSafe('child_time')", {
                msg
            });
            expect(Number(remaining)).toBeLessThanOrEqual(150);
        } finally {
            vm.timeLimit = origTimeLimit;
        }

        expect(
            await vm.runScript(
                "util.outCharLimit === " +
                    runtime.client.config.limits.outCharLimit +
                    " && util.outLineLimit === " +
                    runtime.client.config.limits.outLineLimit,
                { msg }
            )
        ).toBe("true");
    });

    test("resolves aliases and TS tags in executeTag, blocks ExitError spoofing, survives stackTraceLimit=0, and allows omitted msg", async () => {
        const msg = createDiscordMessage("hello");

        await addTag(runtime, "ts_tag", "const n: number = 41; n + 1", "user-1", { type: "ivm", language: "ts" });
        const tsTag = await runtime.client.tagManager.fetch("ts_tag");
        await runtime.client.tagManager.alias(null, tsTag, "", { name: "ts_alias", owner: "user-1" });

        await expect(vm.runScript("util.executeTag('ts_alias')", { msg })).resolves.toBe("42");

        await expect(
            vm.runScript('const e = new Error("spoofed"); e.name = "ExitError"; throw e;', { msg })
        ).rejects.toThrow("spoofed");

        await expect(
            vm.runScript(
                'Error.stackTraceLimit = 0; Error.prepareStackTrace = () => "boom"; msg.reply("still works");',
                { msg }
            )
        ).resolves.toMatchObject({ content: "still works" });

        const EvalContext = (await import("../../../src/vm/isolated-vm/context/EvalContext.js")).default;
        const noMsgContext = new EvalContext({ memLimit: 64, timeLimit: 500 });

        try {
            await noMsgContext.getIsolate({});
            await expect(
                noMsgContext.runScript("typeof msg.id === 'undefined' && typeof msg.author === 'undefined'")
            ).resolves.toEqual([true, null]);
        } finally {
            noMsgContext.dispose();
        }
    });

    test("aborts and disposes active user-inspector context cleanly on TagVM.unload()", async () => {
        await cleanupRuntime(runtime);
        runtime = await createRuntime({
            config: {
                features: {
                    vmInspector: true,
                    userVmInspector: true
                },
                vm: {
                    memLimit: 64,
                    timeLimit: 5 * Util.durationMillis.second,
                    inspector: {
                        connectTimeout: Util.durationMillis.second,
                        userConnectTimeout: Util.durationMillis.second
                    }
                }
            }
        });
        vm = runtime.client.tagVM;

        const run = startInspectedRun(vm, "unload-test", "1 + 1");
        await run.ready;

        expect(vm._activeContexts.size).toBe(1);
        vm.unload();
        run.release();

        await expect(run.result).rejects.toThrow("VM is unloading");
        expect(vm._activeContexts.size).toBe(0);
    }, 20000);
});
