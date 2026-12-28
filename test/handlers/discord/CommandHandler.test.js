import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { createDiscordChannel, createDiscordMessage } from "../../helpers/discordStubs.js";
import { cleanupRuntime, createRuntime } from "../../helpers/runtimeHarness.js";
import CommandParser from "../../../src/parsers/command/CommandParser.js";
import Util from "../../../src/util/Util.js";

let runtime;
let CommandHandler;
let handler;

beforeEach(async () => {
    runtime = await createRuntime({
        loadManagers: true,
        loadVMs: true,
        loadHandlers: true,
        config: { globalTimeLimit: Util.durationMillis.minute }
    });

    ({ default: CommandHandler } = await import("../../../src/handlers/discord/CommandHandler.js"));
    handler = runtime.client.commandHandler;
});

afterEach(async () => {
    await cleanupRuntime(runtime);
    runtime = null;
});

function createReplyCommandHarness(runtime, command, channelName) {
    const channel = createDiscordChannel({ id: channelName }),
        messages = new Map();

    runtime.client.commandManager = {
        isCommand: content => content.startsWith("%"),
        getCommand: content => {
            const parsed = CommandParser.parseInvocation(content, content.slice(1));
            return [command, parsed.name, parsed.argsText, parsed];
        }
    };
    runtime.client.fetchMessage = vi.fn(async (requestedChannelId, messageId) => {
        const msg = messages.get(messageId) ?? null;

        if (msg !== null) {
            expect(msg.channelId).toBe(requestedChannelId);
        }

        return msg;
    });

    const createMessage = (content, id, referencedMessage = null) => {
        const msg = createDiscordMessage(content, {
            id,
            channel,
            reference: referencedMessage === null ? null : { messageId: referencedMessage.id },
            referencedMessage,
            reply: async data => {
                const answer = createDiscordMessage(typeof data === "string" ? data : data.content, {
                    id: `answer-${id}`,
                    channel,
                    createdTimestamp: Date.now()
                });

                messages.set(answer.id, answer);
                return answer;
            }
        });

        messages.set(id, msg);
        return msg;
    };

    return { messages, createMessage };
}

describe("CommandHandler", () => {
    test("keeps the active run when dispatching a subcommand context", async () => {
        const command = runtime.client.commandManager.searchCommands("tag").getSubcmd("list");
        let operation, reservedOperation;
        const execute = vi.spyOn(command, "handler").mockImplementation(context => {
            operation = context.operation;
            reservedOperation = handler.userTracker.getUser(context.author.id).operation;
            return "tag list";
        });

        await expect(handler.execute(createDiscordMessage("%tag list"))).resolves.toBe(true);
        expect(execute).toHaveBeenCalledOnce();
        expect(operation).not.toBeNull();
        expect(operation).toBe(reservedOperation);
        const [context] = execute.mock.calls[0];
        expect(context.operation).toBeNull();
        expect(operation.active).toBe(false);
    });

    test("uses the tracker's duplicate error without a busy callback", () => {
        const cb = vi.fn();

        handler.runForUser("user", () => {
            expect(() => handler.runForUser("user", cb)).toThrow("User already exists");
        });

        expect(cb).not.toHaveBeenCalled();
        expect(handler.userTracker.hasUser("user")).toBe(false);
    });

    test("continues opted-in commands through reply chains with prior contexts", async () => {
        const contexts = [];

        const command = {
            name: "conversation",
            continueOnReply: true,
            async execute(context) {
                contexts.push(context);
                return `answer: ${context.argsText}`;
            }
        };

        const { messages, createMessage } = createReplyCommandHarness(runtime, command, "channel-conversation");

        const question = createMessage("%conversation start", "question-1");
        await expect(handler.execute(question)).resolves.toBe(true);

        const firstAnswer = messages.get("answer-question-1"),
            followUp = createMessage("and then?", "question-2", firstAnswer);
        await expect(handler.execute(followUp)).resolves.toBe(true);

        firstAnswer.createdTimestamp = Date.now() - handler.replyTimeout - 1;

        const secondAnswer = messages.get("answer-question-2"),
            nextFollowUp = createMessage("what next?", "question-3", secondAnswer);
        await expect(handler.execute(nextFollowUp)).resolves.toBe(true);

        expect(contexts.map(context => context.argsText)).toEqual(["start", "and then?", "what next?"]);
        expect(contexts[0].previousContext).toBeNull();
        expect(contexts[1].previousContext.argsText).toBe("start");
        expect(contexts[2].previousContext.argsText).toBe("and then?");
        expect(contexts[2].previousContext.previousContext.argsText).toBe("start");
        expect(contexts[2].previousContext.replyMsg).toBe(firstAnswer);
    });

    test("requires command opt-in and rejects replies after their reply window", async () => {
        expect(runtime.client.commandManager.searchCommands("ping").continueOnReply).toBe(false);

        const command = {
            name: "conversation",
            continueOnReply: true,
            execute: vi.fn(() => "answer")
        };
        const { messages, createMessage } = createReplyCommandHarness(runtime, command, "channel-expiry");

        const question = createMessage("%conversation start", "question-opt-out");
        await expect(handler.execute(question)).resolves.toBe(true);

        const answer = messages.get("answer-question-opt-out"),
            beforeReplyCount = command.execute.mock.calls.length;
        command.continueOnReply = false;

        const optOutReply = createMessage("continue?", "question-opt-out-reply", answer);
        await expect(handler.execute(optOutReply)).resolves.toBe(false);
        expect(command.execute).toHaveBeenCalledTimes(beforeReplyCount);

        command.continueOnReply = true;
        handler.replyTimeout = 10;
        answer.createdTimestamp = Date.now() - handler.replyTimeout - 1;

        const expiredReply = createMessage("too late", "question-expired-reply", answer);
        await expect(handler.execute(expiredReply)).resolves.toBe(false);
        expect(command.execute).toHaveBeenCalledTimes(beforeReplyCount);
    });

    test("ignores non-commands and executes real commands through the reply path", async () => {
        const plainMsg = createDiscordMessage("hello there", {
            reply: vi.fn(async data => ({ content: data }))
        });

        expect(await handler.execute(plainMsg)).toBe(false);
        expect(plainMsg.reply).not.toHaveBeenCalled();

        const addMsg = createDiscordMessage("%tag add alpha body", {
            reply: vi.fn(async data => ({ content: typeof data === "string" ? data : data.content }))
        });

        expect(await handler.execute(addMsg)).toBe(true);
        expect(addMsg.reply).toHaveBeenCalledWith({
            content: ":white_check_mark: Created tag **alpha**."
        });

        const runMsg = createDiscordMessage("%tag alpha", {
            reply: vi.fn(async data => ({ content: typeof data === "string" ? data : data.content }))
        });

        expect(await handler.execute(runMsg)).toBe(true);
        expect(runMsg.reply).toHaveBeenCalledWith({
            content: "body"
        });
    });

    test("reports real execution failures through replyWithError", async () => {
        const pingCmd = runtime.client.commandManager.searchCommands("ping");
        vi.spyOn(pingCmd, "execute").mockRejectedValueOnce(new Error("Command crashed"));

        const msg = createDiscordMessage("%ping", {
            reply: vi.fn(async data => data)
        });

        expect(await handler.execute(msg)).toBe(true);

        const [reply] = msg.reply.mock.calls[0];
        expect(reply.content).toContain("Encountered exception while executing command **ping**");
        expect(reply.files).toHaveLength(1);
        expect(handler.userTracker.hasUser(msg.author.id)).toBe(false);
    });

    test("expires a stuck reservation and keeps its replacement when the old command settles", async () => {
        let releaseFirst, releaseSecond;
        const firstGate = new Promise(resolve => {
            releaseFirst = resolve;
        });
        const secondGate = new Promise(resolve => {
            releaseSecond = resolve;
        });
        const command = {
            name: "hold",
            execute: vi.fn(context => (context.argsText === "first" ? firstGate : secondGate))
        };
        const { createMessage } = createReplyCommandHarness(runtime, command, "channel-hold");
        const firstMsg = createMessage("%hold first", "first");
        const first = handler.execute(firstMsg);
        const tracker = handler.userTracker;
        const userId = firstMsg.author.id;
        let second;

        try {
            await vi.waitFor(() => expect(command.execute).toHaveBeenCalledOnce());
            const expired = tracker.getUser(userId).operation;
            expect(expired.active).toBe(true);

            await tracker.sweepItems(Date.now() + 2 * handler.globalTimeLimit + 1);
            expect(tracker.hasUser(userId)).toBe(false);
            expect(expired.active).toBe(false);

            second = handler.execute(createMessage("%hold second", "second"));
            await vi.waitFor(() => expect(command.execute).toHaveBeenCalledTimes(2));
            const replacement = tracker.getUser(userId).operation;

            releaseFirst("first");
            await expect(first).resolves.toBe(true);
            expect(tracker.getUser(userId).operation).toBe(replacement);
            expect(replacement.active).toBe(true);

            releaseSecond("second");
            await expect(second).resolves.toBe(true);
            expect(tracker.hasUser(userId)).toBe(false);
        } finally {
            releaseFirst();
            releaseSecond();
            await Promise.all([first, second]);
        }
    });

    test("reports tag execution failures through specialized error handler", async () => {
        await runtime.client.tagManager.add("broken", "(", "user-1", { type: "ivm" });

        const msg = createDiscordMessage("%tag broken", {
            reply: vi.fn(async data => data)
        });

        expect(await handler.execute(msg)).toBe(true);

        const [reply] = msg.reply.mock.calls[0];
        expect(reply.content).toContain("Encountered exception while executing tag **broken**:");
        expect(reply.embeds).toHaveLength(1);
    });

    test("supports stateful command-managed replies and edits", async () => {
        const deleteSpy = vi.fn(async () => undefined);
        const editSpy = vi.fn(async data => ({
            id: "reply-1",
            content: typeof data === "string" ? data : data.content,
            edit: editSpy,
            delete: deleteSpy
        }));
        const msg = createDiscordMessage("%stateful", {
            reply: vi.fn(async data => ({
                id: "reply-1",
                content: typeof data === "string" ? data : data.content,
                edit: editSpy,
                delete: deleteSpy
            }))
        });

        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(() => [
                {
                    name: "stateful",
                    async execute(context) {
                        await context.reply("First reply");
                        await context.edit("Second reply");
                    }
                },
                "stateful",
                "",
                {
                    raw: msg.content,
                    content: "stateful",
                    name: "stateful",
                    argsText: ""
                }
            ])
        };

        expect(await handler.execute(msg)).toBe(true);
        expect(msg.reply).toHaveBeenCalledWith({
            content: "First reply"
        });
        expect(editSpy).toHaveBeenCalledWith({
            content: "Second reply",
            embeds: [],
            attachments: [],
            components: []
        });
    });

    test("shows a processing reply for slow commands and edits it with the final output", async () => {
        handler.commandWaitTime = 1;

        const deleteSpy = vi.fn(async () => undefined);
        const editSpy = vi.fn(async data => ({
            id: "reply-1",
            content: typeof data === "string" ? data : data.content,
            edit: editSpy,
            delete: deleteSpy
        }));
        const msg = createDiscordMessage("%slow", {
            reply: vi.fn(async data => ({
                id: "reply-1",
                content: typeof data === "string" ? data : data.content,
                edit: editSpy,
                delete: deleteSpy
            }))
        });

        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(() => [
                {
                    name: "slow",
                    async execute() {
                        await new Promise(resolve => setTimeout(resolve, 10));
                        return "Done";
                    }
                },
                "slow",
                "",
                {
                    raw: msg.content,
                    content: "slow",
                    name: "slow",
                    argsText: ""
                }
            ])
        };

        expect(await handler.execute(msg)).toBe(true);
        expect(msg.reply).toHaveBeenCalledWith({
            content: ":hourglass_flowing_sand: Processing command..."
        });
        expect(editSpy).toHaveBeenCalledWith({
            content: "Done",
            embeds: [],
            attachments: [],
            components: []
        });
    });

    test("times out slow commands and edits the processing reply with a warning", async () => {
        handler.commandWaitTime = 1;
        handler.globalTimeLimit = 5;

        const deleteSpy = vi.fn(async () => undefined);
        const editSpy = vi.fn(async data => ({
            id: "reply-1",
            content: typeof data === "string" ? data : data.content,
            edit: editSpy,
            delete: deleteSpy
        }));
        const msg = createDiscordMessage("%slow-timeout", {
            reply: vi.fn(async data => ({
                id: "reply-1",
                content: typeof data === "string" ? data : data.content,
                edit: editSpy,
                delete: deleteSpy
            }))
        });

        let operation;
        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(() => [
                {
                    name: "slow-timeout",
                    async execute(context) {
                        operation = context.operation;
                        await new Promise(resolve => setTimeout(resolve, 20));
                        return "Too late";
                    }
                },
                "slow-timeout",
                "",
                {
                    raw: msg.content,
                    content: "slow-timeout",
                    name: "slow-timeout",
                    argsText: ""
                }
            ])
        };

        expect(await handler.execute(msg)).toBe(true);
        expect(operation.signal.aborted).toBe(true);
        expect(msg.reply).toHaveBeenCalledWith({
            content: ":hourglass_flowing_sand: Processing command..."
        });
        expect(editSpy).toHaveBeenCalledWith({
            content: ":no_entry_sign: Timed out executing command **slow-timeout**.",
            embeds: [],
            attachments: [],
            components: []
        });
        expect(handler.userTracker.hasUser(msg.author.id)).toBe(false);
    });

    test("edits the live reply message and clears its session and controls when a live command times out", async () => {
        const LiveReply = (await import("../../../src/structures/views/LiveReply.js")).default,
            LiveView = (await import("../../../src/structures/views/LiveView.js")).default;

        handler.commandWaitTime = 1;
        handler.globalTimeLimit = 5;

        let releaseWork, view, updater;
        const gate = new Promise(resolve => (releaseWork = resolve));

        const deleteSpy = vi.fn(async () => undefined);
        const editSpy = vi.fn(async data => ({
            id: "reply-live-1",
            content: data.content,
            embeds: data.embeds,
            components: data.components,
            edit: editSpy,
            delete: deleteSpy
        }));
        const msg = createDiscordMessage("%live-timeout", {
            reply: vi.fn(async data => ({
                id: "reply-live-1",
                content: data.content,
                embeds: data.embeds,
                components: data.components,
                edit: editSpy,
                delete: deleteSpy
            }))
        });

        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(() => [
                {
                    name: "live-timeout",
                    async execute(context) {
                        view = new LiveView({ title: "Live Job", renderResult: () => "unused" });
                        const live = new LiveReply(context, view, { minInterval: 5000 });
                        updater = live.updater;

                        await live.run(async () => {
                            live.update("Working");
                            await gate;
                            return "done";
                        });
                    }
                },
                "live-timeout",
                "",
                {
                    raw: msg.content,
                    content: "live-timeout",
                    name: "live-timeout",
                    argsText: ""
                }
            ])
        };

        try {
            expect(await handler.execute(msg)).toBe(true);
            expect(msg.reply).toHaveBeenCalledOnce();
            expect(editSpy).toHaveBeenCalledWith({
                content: ":no_entry_sign: Timed out executing command **live-timeout**.",
                embeds: [],
                components: [],
                attachments: []
            });
            expect(updater.timer).toBeNull();
            expect(updater.closed).toBe(true);
            expect(view.session).toBeNull();
            expect(handler.userTracker.hasUser(msg.author.id)).toBe(false);
        } finally {
            releaseWork();
        }
    });

    test("does not time out inspector-backed script commands after they disable the watchdog", async () => {
        handler.commandWaitTime = 1;
        handler.globalTimeLimit = 5;

        let onStarted;
        const started = new Promise(resolve => {
            onStarted = resolve;
        });

        const deleteSpy = vi.fn(async () => undefined);
        const editSpy = vi.fn(async data => ({
            id: "reply-1",
            content: typeof data === "string" ? data : data.content,
            edit: editSpy,
            delete: deleteSpy
        }));
        const msg = createDiscordMessage("%eval ```js\n1 + 1\n```", {
            reply: vi.fn(async data => ({
                id: "reply-1",
                content: typeof data === "string" ? data : data.content,
                edit: editSpy,
                delete: deleteSpy
            }))
        });

        runtime.client.tagVM.runScript = async (_, values, options) => {
            onStarted();
            await new Promise(resolve => setTimeout(resolve, 2));
            options.commandContext.disableTimeout();
            await handler.userTracker.sweepItems(Date.now() + 3 * handler.globalTimeLimit);
            expect(handler.userTracker.hasUser(msg.author.id)).toBe(true);
            await new Promise(resolve => setTimeout(resolve, 20));

            return "debugged";
        };

        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

        try {
            const execution = handler.execute(msg);
            await Promise.race([started, execution]);
            await vi.runAllTimersAsync();
            expect(await execution).toBe(true);
            expect(handler.userTracker.hasUser(msg.author.id)).toBe(false);
        } finally {
            vi.useRealTimers();
        }
        expect(msg.reply).toHaveBeenCalledWith({
            content: ":hourglass_flowing_sand: Processing command..."
        });
        expect(editSpy).toHaveBeenCalledWith({
            content: "debugged",
            embeds: [],
            attachments: [],
            components: []
        });
    });

    test("resubmit reruns edited commands and removes prior tracked replies", async () => {
        const firstDeleteSpy = vi.fn(async () => undefined);
        const secondDeleteSpy = vi.fn(async () => undefined);
        const replies = [
            {
                id: "reply-1",
                content: "Initial",
                edit: vi.fn(async data => ({
                    id: "reply-1",
                    content: typeof data === "string" ? data : data.content,
                    edit: vi.fn(),
                    delete: firstDeleteSpy
                })),
                delete: firstDeleteSpy
            },
            {
                id: "reply-2",
                content: "Edited",
                edit: vi.fn(async data => ({
                    id: "reply-2",
                    content: typeof data === "string" ? data : data.content,
                    edit: vi.fn(),
                    delete: secondDeleteSpy
                })),
                delete: secondDeleteSpy
            }
        ];
        const msg = createDiscordMessage("%demo first", {
            id: "msg-1",
            reply: vi.fn(async data => {
                const reply = replies.shift();
                return {
                    ...reply,
                    content: typeof data === "string" ? data : data.content
                };
            })
        });
        const executionFlags = [];

        runtime.client.commandManager = {
            isCommand: vi.fn(content => typeof content === "string" && content.startsWith("%")),
            getCommand: vi.fn(content => {
                const argsText = content.split(" ").slice(1).join(" ");

                return [
                    {
                        name: "demo",
                        async execute(context) {
                            executionFlags.push(context.isEdit);
                            return context.isEdit ? "Edited" : "Initial";
                        }
                    },
                    "demo",
                    argsText,
                    {
                        raw: content,
                        content: content.slice(1),
                        name: "demo",
                        argsText
                    }
                ];
            })
        };

        expect(await handler.execute(msg)).toBe(true);

        msg.content = "%demo second";
        expect(await handler.resubmit(msg)).toBe(true);

        expect(firstDeleteSpy).toHaveBeenCalledTimes(1);
        expect(msg.reply).toHaveBeenNthCalledWith(1, {
            content: "Initial"
        });
        expect(msg.reply).toHaveBeenNthCalledWith(2, {
            content: "Edited"
        });
        expect(executionFlags).toEqual([false, true]);
    });

    test("resubmit removes tracked replies when an edited message is no longer a command", async () => {
        const deleteSpy = vi.fn(async () => undefined);
        const msg = createDiscordMessage("%demo", {
            id: "msg-2",
            reply: vi.fn(async data => ({
                id: "reply-1",
                content: typeof data === "string" ? data : data.content,
                edit: vi.fn(),
                delete: deleteSpy
            }))
        });

        runtime.client.commandManager = {
            isCommand: vi.fn(content => typeof content === "string" && content.startsWith("%")),
            getCommand: vi.fn(content => [
                {
                    name: "demo",
                    async execute() {
                        return "Initial";
                    }
                },
                "demo",
                "",
                {
                    raw: content,
                    content: "demo",
                    name: "demo",
                    argsText: ""
                }
            ])
        };

        expect(await handler.execute(msg)).toBe(true);

        msg.content = "not a command anymore";
        expect(await handler.resubmit(msg)).toBe(true);

        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(msg.reply).toHaveBeenCalledTimes(1);
    });

    test("populates replyMsg on context when message references another message", async () => {
        const referencedMsg = createDiscordMessage("hello original", {
            id: "msg-ref-1"
        });

        runtime.client.fetchMessage = vi.fn(async (chId, msgId) => {
            if (msgId === "msg-ref-1") {
                return referencedMsg;
            }

            return null;
        });

        let capturedContext = null;

        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(content => [
                {
                    name: "testref",
                    async execute(ctx) {
                        capturedContext = ctx;
                        return "ok";
                    }
                },
                "testref",
                "",
                {
                    raw: content,
                    content: "testref",
                    name: "testref",
                    argsText: ""
                }
            ])
        };

        const msgWithRef = createDiscordMessage("%testref", {
            id: "msg-cmd-1",
            channel: createDiscordChannel({ id: "ch-1" }),
            reference: { messageId: "msg-ref-1" },
            reply: vi.fn(async data => data)
        });

        expect(await handler.execute(msgWithRef)).toBe(true);
        expect(runtime.client.fetchMessage).toHaveBeenCalledWith("ch-1", "msg-ref-1");
        expect(capturedContext.replyMsg).toBe(referencedMsg);

        const msgWithoutRef = createDiscordMessage("%testref", {
            id: "msg-cmd-2",
            channel: createDiscordChannel({ id: "ch-1" }),
            reply: vi.fn(async data => data)
        });

        expect(await handler.execute(msgWithoutRef)).toBe(true);
        expect(capturedContext.replyMsg).toBeNull();
    });

    test("aborts command execution and warns if rate limited", async () => {
        const RateLimiter = (await import("../../../src/util/misc/RateLimiter.js")).default;
        const MessageHandler = (await import("../../../src/handlers/discord/MessageHandler.js")).default;

        MessageHandler.rateLimiter = new RateLimiter(1, 5000);

        const msg1 = createDiscordMessage("%tag list", {
            id: "rl-msg-1",
            author: { id: "user-rl" },
            reply: vi.fn(async data => data)
        });

        expect(await handler.execute(msg1)).toBe(true);

        const msg2 = createDiscordMessage("%tag list", {
            id: "rl-msg-2",
            author: { id: "user-rl" },
            reply: vi.fn(async data => data)
        });

        expect(await handler.execute(msg2)).toBe(false);
        expect(msg2.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("slow down")
            })
        );

        MessageHandler.resetRateLimiter();
    });

    test("fast commands do not trigger processing reply and send output directly", async () => {
        handler.commandWaitTime = 50;

        const msg = createDiscordMessage("%fast", {
            reply: vi.fn(async data => ({
                id: "reply-fast",
                content: typeof data === "string" ? data : data.content
            }))
        });

        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(() => [
                {
                    name: "fast",
                    async execute() {
                        return "Fast result";
                    }
                },
                "fast",
                "",
                {
                    raw: msg.content,
                    content: "fast",
                    name: "fast",
                    argsText: ""
                }
            ])
        };

        expect(await handler.execute(msg)).toBe(true);
        expect(msg.reply).toHaveBeenCalledTimes(1);
        expect(msg.reply).toHaveBeenCalledWith({
            content: "Fast result"
        });
    });

    test("cancels and cleans up in-flight processing reply when command finishes before reply resolves", async () => {
        handler.commandWaitTime = 1;

        const deleteSpy = vi.fn(async () => undefined);

        let resolveProcessing;

        const msg = createDiscordMessage("%race", {
            reply: vi.fn(data => {
                const content = typeof data === "string" ? data : data.content;

                if (content.includes("Processing command...")) {
                    return new Promise(resolve => {
                        resolveProcessing = () =>
                            resolve({
                                id: "processing-reply",
                                content,
                                delete: deleteSpy
                            });
                    });
                }

                return Promise.resolve({
                    id: "final-reply",
                    content
                });
            })
        });

        runtime.client.commandManager = {
            isCommand: vi.fn(() => true),
            getCommand: vi.fn(() => [
                {
                    name: "race",
                    async execute() {
                        await new Promise(resolve => setTimeout(resolve, 10));
                        return "Race finished";
                    }
                },
                "race",
                "",
                {
                    raw: msg.content,
                    content: "race",
                    name: "race",
                    argsText: ""
                }
            ])
        };

        expect(await handler.execute(msg)).toBe(true);

        expect(msg.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: "Race finished"
            })
        );

        expect(typeof resolveProcessing === "function").toBe(true);

        resolveProcessing();
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(deleteSpy).toHaveBeenCalled();
    });

    test("manages userTracker lifecycle with sweep interval derived from globalTimeLimit", async () => {
        const clearReplies = vi.spyOn(handler.replyTracker, "clear");
        const destroyUserTracker = vi.spyOn(handler.userTracker, "destroy");

        expect(handler.userTracker._store._sweepLoop.interval).toBe(2 * handler.globalTimeLimit);

        await handler.unload();

        expect(clearReplies).toHaveBeenCalledTimes(1);
        expect(destroyUserTracker).toHaveBeenCalledTimes(1);

        const previousLimit = runtime.client.config.globalTimeLimit;
        runtime.client.config.globalTimeLimit = -1;

        try {
            const unlimitedHandler = new CommandHandler(true);
            unlimitedHandler.load();

            expect(unlimitedHandler.globalTimeLimit).toBe(-1);
            expect(unlimitedHandler.userTracker._store._sweepLoop).toBeNull();

            await unlimitedHandler.unload();
        } finally {
            runtime.client.config.globalTimeLimit = previousLimit;
        }
    });
});
