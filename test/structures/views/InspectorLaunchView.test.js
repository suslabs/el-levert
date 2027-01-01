import { RESTJSONErrorCodes } from "discord.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
    cleanupRuntime,
    createCommandRuntime,
    createDiscordCommandContext,
    getButton,
    getCommand
} from "../../helpers/commandHarness.js";
import { createDiscordInteraction, createDiscordUser } from "../../helpers/discordStubs.js";

let InspectorLaunchView, ReplyResult;
let runtime, handler, ctx;

function makeClick(message, customId, user = ctx.author) {
    return Object.assign(createDiscordInteraction(customId, { user, message }), {
        client: runtime.client.client,
        id: "100000000000000099",
        channelId: ctx.channel.id,
        channel: ctx.channel,
        guildId: ctx.guildId,
        guild: ctx.guild,
        member: null
    });
}

function createAttachInfo(uuid = "secret-ticket-uuid", connectTimeout = null) {
    return {
        devtoolsUrl: null,
        connectTimeout,
        launchConfig: {
            request: "attach",
            type: "node",
            websocketAddress: `ws://127.0.0.1:8080/${uuid}`
        },
        listUrl: `http://127.0.0.1:8080/${uuid}/json/list`,
        uuid,
        websocketUrl: `ws://127.0.0.1:8080/${uuid}`
    };
}

beforeEach(async () => {
    runtime = await createCommandRuntime({
        loadHandlers: true,
        config: {
            commands: { globalTimeLimit: 60000 }
        }
    });

    handler = runtime.client.interactionHandler;
    ctx = createDiscordCommandContext(getCommand(runtime, "eval"), "", {
        handler: runtime.client.commandHandler
    });

    ({ default: InspectorLaunchView } = await import("../../../src/structures/views/InspectorLaunchView.js"));
    ({ default: ReplyResult } = await import("../../../src/structures/command/ReplyResult.js"));
}, 20000);

afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await cleanupRuntime(runtime);
});

describe("InspectorLaunchView", () => {
    test("runs Start -> ephemeral link -> Terminate cancellation past 120s -> atomic clear & redaction", async () => {
        const start = Date.now();
        let now = start;
        vi.spyOn(Date, "now").mockImplementation(() => now);

        const edits = [];
        let runStarted, releaseRun, capturedSignal;

        const startedPromise = new Promise(resolve => {
                runStarted = resolve;
            }),
            runGate = new Promise(resolve => {
                releaseRun = resolve;
            });

        const view = new InspectorLaunchView({
            label: "eval session",
            run: async ({ signal, onInspectorReady }) => {
                capturedSignal = signal;
                await onInspectorReady(createAttachInfo(undefined, 180000));
                runStarted();

                await new Promise((resolve, reject) => {
                    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
                    runGate.then(resolve);
                });

                return "never-reached";
            }
        });

        const promptMsg = await view.send(ctx);
        const origEdit = promptMsg.edit.bind(promptMsg);
        promptMsg.edit = vi.fn(async data => {
            edits.push(data);
            return await origEdit(data);
        });
        view.session.setMessage(promptMsg);

        const startId = getButton(promptMsg, "start");
        expect(startId).toContain("inspector:start:");
        expect(promptMsg.content).toContain("Click **Start** to launch");
        expect(promptMsg.content).not.toContain("\\*");

        const strangerClick = makeClick(promptMsg, startId, createDiscordUser({ id: "stranger" }));
        await expect(handler.execute(strangerClick)).resolves.toBe(true);
        expect(strangerClick.calls).toEqual([
            ["reply", expect.objectContaining({ content: expect.stringContaining("Only the owner"), ephemeral: true })]
        ]);
        expect(capturedSignal).toBeUndefined();

        const startClick = makeClick(promptMsg, startId);
        const startRun = handler.execute(startClick);

        try {
            await startedPromise;

            expect(edits).toHaveLength(1);
            expect(edits[0].components).toHaveLength(1);
            const terminateId = edits[0].components[0].components[0].data.custom_id;
            expect(terminateId).toContain("inspector:terminate:");
            expect(terminateId.length).toBeLessThanOrEqual(100);

            expect(startClick.calls).toEqual([
                ["deferReply", { ephemeral: true }],
                ["editReply", expect.objectContaining({ content: expect.stringContaining("secret-ticket-uuid") })]
            ]);

            const attachContent = startClick.calls[1][1].content;
            expect(attachContent).not.toContain("DevTools");
            expect(attachContent).not.toContain("devtools://");
            expect(attachContent).toContain("**Target List**: `http://127.0.0.1:8080/secret-ticket-uuid/json/list`");
            expect(attachContent).toContain("**WebSocket**: `ws://127.0.0.1:8080/secret-ticket-uuid`");
            expect(attachContent).toContain("**UUID**: `secret-ticket-uuid`");
            expect(attachContent.startsWith("**Inspector session created.** You have **3 minutes** to connect.")).toBe(
                true
            );
            expect(attachContent).toContain("**VS Code launch.json**:\n```json");
            expect(attachContent).not.toContain("\\");

            now = start + 180000;
            await runtime.client.commandHandler.userTracker.sweepItems(now);
            await handler.tracker.sweepItems(now);
            expect(runtime.client.commandHandler.userTracker.hasUser(ctx.author.id)).toBe(true);
            expect(handler.getSession(view.session.id)).toBe(view.session);

            const terminateClick = makeClick(promptMsg, terminateId);
            await expect(handler.execute(terminateClick)).resolves.toBe(true);
            await expect(startRun).resolves.toBe(true);

            expect(capturedSignal.aborted).toBe(true);
            expect(handler.getSession(view.session?.id ?? "missing")).toBeNull();
            expect(view.session).toBeNull();

            expect(edits).toHaveLength(2);
            expect(edits[1]).toMatchObject({
                content: expect.stringContaining("Terminated eval session"),
                embeds: [],
                attachments: [],
                components: []
            });

            expect(startClick.calls.at(-1)).toEqual([
                "editReply",
                expect.objectContaining({ content: expect.stringContaining("Attach link revoked") })
            ]);
        } finally {
            releaseRun();
            await Promise.allSettled([startRun]);
        }
    });

    test("handles busy owner, deferReply failure retry, and deleted prompt before VM start", async () => {
        const runSpy = vi.fn(async () => "ok");
        const view = new InspectorLaunchView({ label: "eval session", run: runSpy });
        const promptMsg = await view.send(ctx);
        const startId = getButton(promptMsg, "start");

        await runtime.client.commandHandler.runForUser(ctx.author.id, async () => {
            const busyClick = makeClick(promptMsg, startId);
            await expect(handler.execute(busyClick)).resolves.toBe(false);
            expect(busyClick.calls).toEqual([
                [
                    "reply",
                    expect.objectContaining({ content: expect.stringContaining("previous command"), ephemeral: true })
                ]
            ]);
            expect(view.session.active).toBe(true);
            expect(runSpy).not.toHaveBeenCalled();
        });

        const failDefer = makeClick(promptMsg, startId);
        vi.spyOn(failDefer, "deferReply").mockRejectedValueOnce(new Error("token timeout"));
        await expect(handler.execute(failDefer)).resolves.toBe(false);
        expect(view.session.active).toBe(true);
        expect(view.session.operation).toBeNull();
        expect(runSpy).not.toHaveBeenCalled();

        promptMsg.edit = vi.fn(async () => {
            const err = new Error("Unknown Message");
            err.code = RESTJSONErrorCodes.UnknownMessage;
            throw err;
        });

        const deadPromptClick = makeClick(promptMsg, startId);
        await expect(handler.execute(deadPromptClick)).resolves.toBe(true);
        expect(runSpy).not.toHaveBeenCalled();
        expect(view.session).toBeNull();
        expect(deadPromptClick.calls).toEqual([
            ["deferReply", { ephemeral: true }],
            ["editReply", expect.objectContaining({ content: expect.stringContaining("Could not start") })]
        ]);
    });

    test("redacts logs on attach-link delivery failure and tolerates deleted message at completion", async () => {
        const errorSpy = vi.spyOn(runtime.client.logger, "error");
        let capturedSignal;

        const failAttachView = new InspectorLaunchView({
            label: "eval session",
            run: async ({ signal, onInspectorReady }) => {
                capturedSignal = signal;
                await onInspectorReady(createAttachInfo("super-secret-ticket"));
                return "never";
            }
        });

        const promptMsg = await failAttachView.send(ctx);
        const edits = [];
        const origEdit = promptMsg.edit.bind(promptMsg);
        promptMsg.edit = vi.fn(async data => {
            edits.push(data);
            return await origEdit(data);
        });

        const startId = getButton(promptMsg, "start");
        const startClick = makeClick(promptMsg, startId);
        vi.spyOn(startClick, "editReply")
            .mockRejectedValueOnce(Object.assign(new Error("boom ws://secret-url"), { status: 500, code: 50001 }))
            .mockResolvedValueOnce({});

        await expect(handler.execute(startClick)).resolves.toBe(true);
        expect(capturedSignal.aborted).toBe(true);

        const attachLog = errorSpy.mock.calls.find(call => String(call[0]).includes("attach link"));
        expect(attachLog).toBeDefined();
        expect(attachLog[1]).toEqual({ name: "Error", status: 500, code: 50001 });
        expect(JSON.stringify(attachLog)).not.toContain("super-secret-ticket");
        expect(JSON.stringify(attachLog)).not.toContain("ws://");

        expect(edits[1].content).toContain("could not be delivered");
        expect(failAttachView.session).toBeNull();

        const deletedMidRunView = new InspectorLaunchView({
            label: "tag **demo**",
            run: async ({ onInspectorReady }) => {
                await onInspectorReady(createAttachInfo("mid-run-ticket"));
                return "done";
            },
            formatResult: out => new ReplyResult(out, { useConfigLimits: true })
        });

        const msg2 = await deletedMidRunView.send(ctx);
        let editCount = 0;
        const origEdit2 = msg2.edit.bind(msg2);
        msg2.edit = vi.fn(async data => {
            if (++editCount === 2) {
                throw Object.assign(new Error("Unknown Message"), { code: RESTJSONErrorCodes.UnknownMessage });
            }

            return await origEdit2(data);
        });

        const click2 = makeClick(msg2, getButton(msg2, "start"));
        await expect(handler.execute(click2)).resolves.toBe(true);
        expect(deletedMidRunView.session).toBeNull();
        expect(click2.calls.at(-1)).toEqual([
            "editReply",
            expect.objectContaining({ content: expect.stringContaining("Attach link revoked") })
        ]);
    });

    test("does not claim an attach link was revoked when run fails before onInspectorReady", async () => {
        const view = new InspectorLaunchView({
            label: "eval session",
            run: async () => {
                throw new Error("isolate setup failed");
            }
        });

        const promptMsg = await view.send(ctx);
        const startClick = makeClick(promptMsg, getButton(promptMsg, "start"));

        await expect(handler.execute(startClick)).resolves.toBe(true);
        expect(startClick.calls.at(-1)).toEqual([
            "editReply",
            expect.objectContaining({ content: expect.stringContaining("before an attach link was issued") })
        ]);
        expect(view.session).toBeNull();
    });

    test("updates both the public prompt and ephemeral reply when the ticket expires", async () => {
        const edits = [];
        const view = new InspectorLaunchView({
            label: "eval session",
            run: async ({ onInspectorReady }) => {
                await onInspectorReady(createAttachInfo("expiring-ticket", 180000));
                throw new Error("Inspector wasn't connected in time");
            }
        });

        const promptMsg = await view.send(ctx);
        const origEdit = promptMsg.edit.bind(promptMsg);
        promptMsg.edit = vi.fn(async data => {
            edits.push(data);
            return await origEdit(data);
        });

        const startClick = makeClick(promptMsg, getButton(promptMsg, "start"));
        await expect(handler.execute(startClick)).resolves.toBe(true);

        expect(edits).toHaveLength(2);
        expect(edits[1]).toMatchObject({
            components: [],
            embeds: [
                expect.objectContaining({ description: expect.stringContaining("Inspector wasn't connected in time") })
            ]
        });
        expect(startClick.calls.at(-1)).toEqual([
            "editReply",
            expect.objectContaining({ content: expect.stringContaining("Attach link revoked") })
        ]);
        expect(view.session).toBeNull();
    });
});
