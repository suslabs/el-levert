import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction, createDiscordMessage } from "../../helpers/discordStubs.js";

let runtime, handler;
let LiveReply, LiveView, RawReplyView, ButtonComponent, ControlRowComponent, ComponentSession, HandlerError;

beforeEach(async () => {
    runtime = await createCommandRuntime({ loadHandlers: true });
    LiveReply = (await import("../../../src/structures/views/LiveReply.js")).default;
    LiveView = (await import("../../../src/structures/views/LiveView.js")).default;
    RawReplyView = (await import("../../../src/structures/views/RawReplyView.js")).default;
    ButtonComponent = (await import("../../../src/structures/components/ButtonComponent.js")).default;
    ControlRowComponent = (await import("../../../src/structures/components/ControlRowComponent.js")).default;
    ComponentSession = (await import("../../../src/structures/interaction/ComponentSession.js")).default;
    HandlerError = (await import("../../../src/errors/HandlerError.js")).default;
    handler = runtime.client.interactionHandler;
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
    runtime = null;
});

function createContext(overrides = {}) {
    const payloads = [],
        sentMsg = {
            id: "live-msg-1",
            channel: { id: "channel-1" },
            guild: { id: "guild-1" },
            content: "",
            embeds: [],
            components: [],
            edit: vi.fn(async data => {
                payloads.push(data);
                return Object.assign(sentMsg, data);
            })
        };

    const msg = createDiscordMessage("%ping", {
        reply: vi.fn(async data => {
            payloads.push(data);
            return Object.assign(sentMsg, data);
        }),
        ...overrides
    });

    const ctx = createDiscordCommandContext(getCommand(runtime, "ping"), "", {
        msg,
        handler: runtime.client.commandHandler
    });

    return { ctx, payloads, sentMsg };
}

describe("LiveReply", () => {
    test("starts work in the publish continuation when onPublish is absent", async () => {
        const { ctx } = createContext();
        const view = new LiveView({ renderResult: result => result });
        const live = new LiveReply(ctx, view);
        const start = vi.spyOn(live.updater, "start");
        const work = vi.fn(() => "done");

        const completion = live.run(work);
        const [publication] = start.mock.results;
        await publication.value;
        const started = work.mock.calls.length;
        await completion;

        expect(started).toBe(1);
    });

    test("validates view and work arguments", async () => {
        const { ctx } = createContext();
        expect(() => new LiveReply(ctx, null)).toThrow(HandlerError);

        const view = new LiveView({ title: "Job", renderResult: out => out }),
            live = new LiveReply(ctx, view);

        await expect(live.run(null)).rejects.toThrow(HandlerError);
    });

    test("publishes initial status, accepts string progress & result values, and clears stale components/embeds on finish", async () => {
        const { ctx, payloads } = createContext(),
            view = new LiveView({
                title: "Job",
                renderResult: res => `Result: ${res}`
            }),
            live = new LiveReply(ctx, view);

        await runtime.client.commandHandler.runForUser(ctx.author.id, async operation => {
            await ctx.runOperation(operation, async () => {
                const msg = await live.run(async runner => {
                    expect(runner.signal).toBe(operation.signal);
                    runner.update("Working");
                    return "ok";
                });

                expect(msg.content).toBe("Result: ok");
            });
        });

        expect(payloads).toHaveLength(2);
        expect(payloads[0].embeds[0].author.name).toBe("Job - Running...");
        expect(payloads[0].components).toHaveLength(1);
        expect(payloads[1]).toMatchObject({
            content: "Result: ok",
            embeds: [],
            components: []
        });
        expect(view.session).toBeNull();
    });

    test("supports custom domain progress shapes without overriding renderInitial", async () => {
        const { ctx, payloads } = createContext(),
            view = new LiveView({
                title: "Runner",
                renderProgress: logs => `Lines: ${logs.join(", ")}`,
                renderResult: out => `Done: ${out}`
            }),
            live = new LiveReply(ctx, view, { minInterval: 0 });

        await runtime.client.commandHandler.runForUser(ctx.author.id, operation =>
            ctx.runOperation(operation, () =>
                live.run(async runner => {
                    runner.update(["a", "b"]);
                    await new Promise(resolve => setTimeout(resolve, 10));
                    return "ok";
                })
            )
        );

        expect(payloads[0].embeds[0].author.name).toBe("Runner - Running...");
        expect(payloads[1]).toMatchObject({ content: "Lines: a, b", embeds: [], components: [] });
        expect(payloads[2]).toMatchObject({ content: "Done: ok", embeds: [], components: [] });
    });

    test("keeps session alive and releases operation when onComplete returns true", async () => {
        const { ctx, sentMsg } = createContext();
        let nextRowId;

        const view = new LiveView({
            title: "Interactive Job",
            renderResult: res => {
                nextRowId = ComponentSession.createCustomId("live", "more", view.session.id);
                return new RawReplyView({
                    content: res,
                    ...new ControlRowComponent([new ButtonComponent({ id: nextRowId, label: "More" })]).render()
                });
            }
        });
        const live = new LiveReply(ctx, view, { label: "job" });

        await runtime.client.commandHandler.runForUser(ctx.author.id, operation =>
            ctx.runOperation(operation, () =>
                live.run(async () => "done", {
                    onComplete: (result, msg, session) => {
                        expect(result).toBe("done");
                        expect(msg).toBe(sentMsg);
                        expect(session.operation).toBe(operation);
                        return true;
                    }
                })
            )
        );

        expect(view.session).not.toBeNull();
        expect(view.session.operation).toBeNull();
        expect(view.session.message).toBe(sentMsg);
        expect(handler.getSession(view.session.id)).toBe(view.session);

        view.closeSession();
    });

    test("maps errors through onError and closes session", async () => {
        const { ctx, payloads } = createContext(),
            view = new LiveView({
                title: "Job",
                renderResult: () => "never"
            }),
            live = new LiveReply(ctx, view),
            onError = vi.fn(() => new HandlerError("sanitized failure"));

        await live.run(
            async () => {
                throw new HandlerError("raw failure");
            },
            { onError }
        );

        expect(onError).toHaveBeenCalledOnce();
        expect(payloads.at(-1).embeds[0].description).toBe(":no_entry_sign: Sanitized failure.");
        expect(payloads.at(-1).components).toEqual([]);
        expect(view.session).toBeNull();
    });

    test("handles click cancellation while an updater edit is pending and clears timers/sessions on external abort even before work settles", async () => {
        const { ctx, payloads, sentMsg } = createContext();
        let releaseWork, resolveQueued;
        const gate = new Promise(resolve => (releaseWork = resolve)),
            queued = new Promise(resolve => (resolveQueued = resolve));

        const view = new LiveView({
            title: "Long Job",
            cancelMessage: "Job stopped.",
            renderResult: () => "too late"
        });
        const live = new LiveReply(ctx, view);

        const running = runtime.client.commandHandler.runForUser(ctx.author.id, operation =>
            ctx.runOperation(operation, () =>
                live.run(async () => {
                    await gate;
                    return "finished";
                })
            )
        );

        await vi.waitFor(() => expect(payloads).toHaveLength(1));

        live.updater.queue = queued;
        const [button] = payloads[0].components[0].toJSON().components,
            cancelClick = createDiscordInteraction(button.custom_id, { user: ctx.author, message: sentMsg });

        const cancelling = handler.execute(cancelClick);

        await vi.waitFor(() => expect(cancelClick.deferred).toBe(true));
        expect(view.session).not.toBeNull();

        resolveQueued();
        releaseWork();

        await expect(cancelling).resolves.toBe(true);
        await expect(running).resolves.toBeNull();
        expect(payloads.at(-1).embeds[0].description).toBe(":no_entry_sign: Job stopped.");
        expect(payloads.at(-1).components).toEqual([]);
        expect(view.session).toBeNull();

        const external = createContext(),
            extView = new LiveView({ title: "External", renderResult: () => "unused" }),
            extLive = new LiveReply(external.ctx, extView, { minInterval: 5000 });

        let releaseExt;
        const extGate = new Promise(resolve => (releaseExt = resolve));

        const extRun = runtime.client.commandHandler.runForUser(external.ctx.author.id, operation =>
            external.ctx.runOperation(operation, async () => {
                const job = extLive.run(async () => {
                    extLive.update("Step 1");
                    await extGate;
                    return "ignored";
                });
                await vi.waitFor(() => expect(extLive.updater.timer).not.toBeNull());
                operation.abort();
                await Promise.resolve();

                expect(extLive.updater.timer).toBeNull();
                expect(extLive.updater.closed).toBe(true);
                expect(extView.session).toBeNull();

                releaseExt();
                return await job;
            })
        );

        await expect(extRun).resolves.toBeNull();
    });

    test("bails cleanly if initial publish returns null", async () => {
        const { ctx } = createContext({ reply: vi.fn(async () => null) }),
            work = vi.fn(),
            view = new LiveView({ title: "Job", renderResult: () => "unused" }),
            live = new LiveReply(ctx, view);

        await expect(live.run(work)).resolves.toBeNull();
        expect(work).not.toHaveBeenCalled();
        expect(live.updater.closed).toBe(true);
        expect(view.session).toBeNull();
    });

    test("skips already-aborted runs without publishing or running work", async () => {
        const { ctx, payloads } = createContext({ id: "msg-aborted" }),
            work = vi.fn(),
            view = new LiveView({ title: "Job", renderResult: () => "unused" }),
            live = new LiveReply(ctx, view);

        await runtime.client.commandHandler.runForUser(ctx.author.id, operation => {
            operation.abort();
            return ctx.runOperation(operation, async () => {
                await expect(live.run(work)).resolves.toBeNull();
            });
        });

        expect(work).not.toHaveBeenCalled();
        expect(payloads).toEqual([]);
    });

    test("closes updater and session when initial publish rejects", async () => {
        const { ctx } = createContext({
                id: "msg-fail",
                reply: vi.fn(async () => {
                    throw new HandlerError("publish failed");
                })
            }),
            view = new LiveView({ title: "Job", renderResult: () => "unused" }),
            live = new LiveReply(ctx, view);

        await expect(live.run(async () => "ok")).rejects.toThrow("publish failed");
        expect(live.updater.closed).toBe(true);
        expect(view.session).toBeNull();
    });

    test("preserves user onCancel hooks alongside LiveReply cancellation", async () => {
        const userCancel = vi.fn(),
            { ctx, payloads, sentMsg } = createContext({ id: "msg-cancel" }),
            view = new LiveView({ title: "Job", onCancel: userCancel, renderResult: () => "unused" }),
            live = new LiveReply(ctx, view);

        let releaseWork;
        const gate = new Promise(resolve => (releaseWork = resolve));
        const running = runtime.client.commandHandler.runForUser(ctx.author.id, operation =>
            ctx.runOperation(operation, () => live.run(() => gate))
        );

        await vi.waitFor(() => expect(payloads).toHaveLength(1));
        const [btn] = payloads[0].components[0].toJSON().components,
            click = createDiscordInteraction(btn.custom_id, { user: ctx.author, message: sentMsg });

        await expect(handler.execute(click)).resolves.toBe(true);
        releaseWork();
        await running;
        expect(userCancel).toHaveBeenCalledOnce();
    });

    test("does not run onComplete or keep session open if aborted while final edit is in flight", async () => {
        let resolveEdit;
        const { ctx, sentMsg } = createContext({ id: "msg-finish" });
        sentMsg.edit = vi.fn(() => new Promise(resolve => (resolveEdit = resolve)));

        const onComplete = vi.fn(() => true),
            view = new LiveView({ title: "Job", renderResult: () => "done" }),
            live = new LiveReply(ctx, view);

        const running = runtime.client.commandHandler.runForUser(ctx.author.id, operation =>
            ctx.runOperation(operation, async () => {
                const pending = live.run(async () => "res", { onComplete });
                await vi.waitFor(() => expect(sentMsg.edit).toHaveBeenCalledOnce());

                operation.abort();
                resolveEdit(sentMsg);
                return await pending;
            })
        );

        await expect(running).resolves.toBeNull();
        expect(onComplete).not.toHaveBeenCalled();
        expect(view.session).toBeNull();
    });
});
