import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { addTag, cleanupRuntime, createCommandRuntime } from "../helpers/commandHarness.js";
import { createDiscordMessage, defaultReplyValue } from "../helpers/discordStubs.js";
import { createRuntime } from "../helpers/runtimeHarness.js";

import Util from "../../src/util/Util.js";

let activeRuntime = null;

beforeEach(async () => {
    activeRuntime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });
}, 30000);

afterEach(async () => {
    if (activeRuntime !== null) {
        const runtime = activeRuntime;
        activeRuntime = null;
        await cleanupRuntime(runtime);
    }
}, 30000);

async function createDispatcher(dispatch, options = {}) {
    if (options.bridgeBotIds != null) {
        activeRuntime.client.config.bridge.enabled = true;
        activeRuntime.client.config.bridge.botIds = options.bridgeBotIds;
    }

    activeRuntime.client._setOtherConfigs();

    const MessageDispatcher = (await import("../../src/client/MessageDispatcher.js")).default,
        MessageHandler = (await import("../../src/handlers/discord/MessageHandler.js")).default;

    class TestMessageHandler extends MessageHandler {
        static $name = "testMessageHandler";

        async execute(msg) {
            return await dispatch("execute", msg);
        }

        async delete(msg) {
            return await dispatch("delete", msg);
        }

        async resubmit(msg) {
            return await dispatch("resubmit", msg);
        }
    }

    const handler = new TestMessageHandler(activeRuntime.client.config, activeRuntime.client.reactions);
    activeRuntime.client.handlerList = [handler];

    return {
        MessageDispatcher,
        dispatcher: new MessageDispatcher(activeRuntime.client)
    };
}

function createGate() {
    let resolve;
    const promise = new Promise(done => {
        resolve = done;
    });
    return { promise, resolve };
}

describe("MessageDispatcher", () => {
    test("skips non-bridge bot messages", async () => {
        const dispatch = vi.fn();
        const { dispatcher } = await createDispatcher(dispatch);

        const msg = { author: { id: "bot-1", bot: true } };

        expect(dispatcher.shouldProcess(msg)).toBe(false);

        await dispatcher.processCreate(msg);
        expect(dispatch).not.toHaveBeenCalled();
    });

    test("routes create, delete, and edit events through the message handlers", async () => {
        const dispatch = vi.fn();
        const { dispatcher } = await createDispatcher(dispatch, { bridgeBotIds: ["bridge-bot"] });

        const bridgeMsg = { id: "bridge-msg", author: { id: "bridge-bot", bot: true } };
        const userMsg = {
            id: "msg",
            author: { id: "user-1", bot: false },
            content: "new command",
            createdTimestamp: Date.now(),
            editedTimestamp: Date.now()
        };
        const oldMsg = {
            content: "old command"
        };

        expect(dispatcher.shouldProcess(bridgeMsg)).toBe(true);
        expect(dispatcher.shouldProcess(userMsg)).toBe(true);

        await dispatcher.processCreate(bridgeMsg);
        await dispatcher.processDelete(userMsg);
        await dispatcher.processEdit(oldMsg, userMsg);

        expect(dispatch).toHaveBeenNthCalledWith(1, "execute", bridgeMsg);
        expect(dispatch).toHaveBeenNthCalledWith(2, "delete", userMsg);
        expect(dispatch).toHaveBeenNthCalledWith(3, "resubmit", userMsg);
    });

    test("guards against ghost/partial message edits via shouldProcessEdit", async () => {
        const { MessageDispatcher, dispatcher } = await createDispatcher(vi.fn());

        const now = Date.now();

        // 1. Missing or null editedTimestamp
        expect(dispatcher.shouldProcessEdit({ content: "old" }, { editedTimestamp: null })).toBe(false);
        expect(dispatcher.shouldProcessEdit({ content: "old" }, { content: "new", createdTimestamp: now })).toBe(false);

        // 2. Message created more than maxEditAge (2 minutes) ago
        expect(
            dispatcher.shouldProcessEdit(
                { content: "old" },
                {
                    content: "new",
                    createdTimestamp: now - MessageDispatcher.maxEditAge - 1000,
                    editedTimestamp: now
                }
            )
        ).toBe(false);

        // 3. Edit occurred more than maxEditDelay (10 seconds) ago
        expect(
            dispatcher.shouldProcessEdit(
                { content: "old" },
                {
                    content: "new",
                    createdTimestamp: now,
                    editedTimestamp: now - MessageDispatcher.maxEditDelay - 1000
                }
            )
        ).toBe(false);

        // 4. Cached old message with identical content
        expect(
            dispatcher.shouldProcessEdit(
                { content: "same", partial: false },
                {
                    content: "same",
                    createdTimestamp: now,
                    editedTimestamp: now
                }
            )
        ).toBe(false);

        // 5. Uncached (partial) old message allows processing even with identical content
        expect(
            dispatcher.shouldProcessEdit(
                { content: "same", partial: true },
                {
                    content: "same",
                    createdTimestamp: now,
                    editedTimestamp: now
                }
            )
        ).toBe(true);

        // 6. Valid fresh edit with changed content
        expect(
            dispatcher.shouldProcessEdit(
                { content: "old", partial: false },
                {
                    content: "new",
                    createdTimestamp: now,
                    editedTimestamp: now
                }
            )
        ).toBe(true);
    });

    test("handles partial newMsg fetch resolution and rejection in processEdit", async () => {
        const dispatch = vi.fn();
        const { dispatcher } = await createDispatcher(dispatch);

        const now = Date.now();

        // Fetch throws (e.g. message deleted before fetch completes)
        const deletedPartialMsg = {
            id: "partial",
            partial: true,
            fetch: vi.fn().mockRejectedValue(new Error("Unknown Message"))
        };
        await dispatcher.processEdit({ partial: true }, deletedPartialMsg);
        expect(dispatch).not.toHaveBeenCalled();

        // Fetch succeeds and message passes guards
        const successfulFetchedMsg = {
            id: "partial",
            author: { id: "user-1", bot: false },
            content: "fetched new",
            createdTimestamp: now,
            editedTimestamp: now,
            partial: false
        };
        const validPartialMsg = {
            id: "partial",
            partial: true,
            fetch: vi.fn().mockResolvedValue(successfulFetchedMsg)
        };
        await dispatcher.processEdit({ content: "old" }, validPartialMsg);
        expect(dispatch).toHaveBeenCalledWith("resubmit", successfulFetchedMsg);
    });

    test("keeps the first successful message handler and skips other handler types", async () => {
        const MessageDispatcher = (await import("../../src/client/MessageDispatcher.js")).default,
            Handler = (await import("../../src/handlers/Handler.js")).default,
            MessageHandler = (await import("../../src/handlers/discord/MessageHandler.js")).default;

        class NonMessageHandler extends Handler {
            static $name = "nonMessage";

            execute() {}
        }

        class TestMessageHandler extends MessageHandler {
            static $name = "testMessage";

            constructor(result) {
                super(activeRuntime.client.config, activeRuntime.client.reactions);
                vi.spyOn(this, "execute").mockResolvedValue(result);
            }

            async execute() {
                return false;
            }
        }

        const skipped = new NonMessageHandler(),
            first = new TestMessageHandler(false),
            second = new TestMessageHandler(true),
            last = new TestMessageHandler(true);

        vi.spyOn(skipped, "execute");

        activeRuntime.client.handlerList = [skipped, first, second, last];
        const dispatcher = new MessageDispatcher(activeRuntime.client);

        const msg = createDiscordMessage("command");
        await dispatcher.processCreate(msg);

        expect(skipped.execute).not.toHaveBeenCalled();
        expect(first.execute).toHaveBeenCalledExactlyOnceWith(msg);
        expect(second.execute).toHaveBeenCalledExactlyOnceWith(msg);
        expect(last.execute).not.toHaveBeenCalled();
    });

    test("keeps the latest eligible pending edit even if its queue wait exceeds the edit delay", async () => {
        const active = createGate();
        const dispatch = vi.fn().mockReturnValueOnce(active.promise);
        const { dispatcher } = await createDispatcher(dispatch);

        const msg = createDiscordMessage("original");
        const firstEdit = { ...msg, content: "first", editedTimestamp: Date.now() };
        const latestEdit = { ...firstEdit, content: "latest" };
        const badFetch = {
            id: msg.id,
            partial: true,
            fetch: vi.fn().mockRejectedValue(new Error("Unknown Message"))
        };

        const create = dispatcher.processCreate(msg);
        const first = dispatcher.processEdit(msg, firstEdit);
        const latest = dispatcher.processEdit(firstEdit, latestEdit);
        const partial = dispatcher.processEdit(latestEdit, badFetch);
        const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + Util.durationMillis.minute);

        try {
            active.resolve();
            await Promise.all([create, first, latest, partial]);
        } finally {
            now.mockRestore();
        }

        expect(dispatch.mock.calls).toEqual([
            ["execute", msg],
            ["resubmit", latestEdit]
        ]);
    });

    test("lets a deletion supersede an edit waiting on a partial fetch", async () => {
        const fetch = createGate();
        const dispatch = vi.fn();
        const { dispatcher } = await createDispatcher(dispatch);

        const msg = createDiscordMessage("old");
        const partial = { id: msg.id, partial: true, fetch: vi.fn(() => fetch.promise) };
        const edit = dispatcher.processEdit(msg, partial);
        const deletion = dispatcher.processDelete(msg);

        expect(partial.fetch).toHaveBeenCalledOnce();
        expect(dispatch).not.toHaveBeenCalled();
        fetch.resolve({ ...msg, content: "new", editedTimestamp: Date.now() });
        await Promise.all([edit, deletion]);

        expect(dispatch).toHaveBeenCalledExactlyOnceWith("delete", msg);
    });

    test("continues after a handler rejection and dispatches unrelated messages independently", async () => {
        const active = createGate();
        const dispatch = vi.fn().mockImplementationOnce(async () => {
            await active.promise;
            throw new Error("handler failed");
        });
        const { dispatcher } = await createDispatcher(dispatch);

        const msg = createDiscordMessage("original");
        const other = createDiscordMessage("other", { id: "other-msg" });
        const edit = { ...msg, content: "edited", editedTimestamp: Date.now() };

        const failed = expect(dispatcher.processCreate(msg)).rejects.toThrow("handler failed");
        const queued = dispatcher.processEdit(msg, edit);
        await dispatcher.processCreate(other);

        active.resolve();
        await Promise.all([failed, queued]);

        expect(dispatch.mock.calls).toEqual([
            ["execute", msg],
            ["execute", other],
            ["resubmit", edit]
        ]);
    });

    test("deletes the reply tracked by a command whose send was in flight at deletion", async () => {
        await cleanupRuntime(activeRuntime);
        activeRuntime = null;

        const runtime = await createCommandRuntime({
            loadHandlers: true,
            config: { commands: { waitTime: -1 } }
        });

        const sending = createGate();
        const sent = createGate();
        const remove = vi.fn();

        try {
            await addTag(runtime, "alpha", "tag body");

            const msg = createDiscordMessage("%tag alpha", {
                reply: async data => {
                    sending.resolve(data);
                    await sent.promise;
                    return { ...(await defaultReplyValue(data)), delete: remove };
                }
            });

            const create = runtime.client.messageDispatcher.processCreate(msg);
            await expect(sending.promise).resolves.toMatchObject({ content: "tag body" });

            const queuedEdit = runtime.client.messageDispatcher.processEdit(msg, {
                ...msg,
                content: "%tag unknown",
                editedTimestamp: Date.now()
            });
            const deletion = runtime.client.messageDispatcher.processDelete(msg);
            sent.resolve();
            await Promise.all([create, queuedEdit, deletion]);

            expect(remove).toHaveBeenCalledOnce();
            expect(runtime.client.commandHandler.getReply(msg)).toBeNull();
        } finally {
            sent.resolve();
            await cleanupRuntime(runtime);
        }
    });
});
