import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import { cleanupRuntime, createRuntime } from "../../../helpers/runtimeHarness.js";

let runtime, IsolateInspector, InspectorSession, InspectorModes, VMUtil;

beforeAll(async () => {
    runtime = await createRuntime({
        loadManagers: false,
        loadVMs: false
    });

    IsolateInspector = (await import("../../../../src/vm/isolated-vm/inspector/IsolateInspector.js")).default;
    InspectorSession = (await import("../../../../src/vm/isolated-vm/inspector/InspectorSession.js")).default;
    InspectorModes = (await import("../../../../src/vm/isolated-vm/inspector/InspectorModes.js")).default;
    VMUtil = (await import("../../../../src/util/vm/VMUtil.js")).default;
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

afterAll(async () => {
    await cleanupRuntime(runtime);
});

describe("IsolateInspector branch coverage", () => {
    test("guards disabled mode and validates constructor requirements", async () => {
        expect(() => new IsolateInspector(true, {})).toThrow("No reply function provided");

        const defaultInspector = new IsolateInspector(false);
        expect(defaultInspector.getDebuggerCode("1 + 1")).toBe("1 + 1");

        const inspector = new IsolateInspector(false, {});

        expect(inspector.getDebuggerCode("1 + 1")).toBe("1 + 1");
        await expect(inspector.waitForConnection()).resolves.toBeUndefined();

        inspector.create({
            createInspectorSession: vi.fn()
        });

        expect(inspector._channel).toBeNull();
    });

    test("handles connection lifecycle, message dispatch, and reply failures", async () => {
        vi.useFakeTimers();

        const channel = {
            dispatchProtocolMessage: vi.fn(),
            dispose: vi.fn()
        };

        const isolate = {
            createInspectorSession: vi.fn(() => channel)
        };

        const sendReply = vi.fn();
        const inspector = new IsolateInspector(true, {
            sendReply,
            connectTimeout: 150
        });

        const errorSpy = vi.spyOn(runtime.client.logger, "error");

        inspector.create(isolate);
        expect(inspector.getDebuggerCode("2 + 2")).toBe(VMUtil.addDebuggerStmt("2 + 2"));

        channel.onResponse(null, "alpha");
        channel.onNotification("beta");

        expect(sendReply).toHaveBeenNthCalledWith(1, "alpha");
        expect(sendReply).toHaveBeenNthCalledWith(2, "beta");

        inspector.sendMessage(Buffer.from("gamma"));
        inspector.sendMessage("delta");
        expect(channel.dispatchProtocolMessage).toHaveBeenCalledWith("gamma");
        expect(channel.dispatchProtocolMessage).toHaveBeenCalledWith("delta");
        expect(() => inspector.sendMessage(5)).toThrow("Invalid message provided");

        inspector.onConnection();
        const pending = inspector.waitForConnection();
        await vi.advanceTimersByTimeAsync(100);
        await expect(pending).resolves.toBeUndefined();

        expect(inspector.connected).toBe(true);

        inspector.onDisconnect();
        expect(inspector.connected).toBe(false);
        expect(inspector._channel).toBeNull();

        const reconnect = new IsolateInspector(true, {
            sendReply
        });

        reconnect.isolate = isolate;
        reconnect.onConnection();

        expect(reconnect.connected).toBe(true);
        expect(isolate.createInspectorSession).toHaveBeenCalledTimes(2);

        const failing = new IsolateInspector(true, {
            sendReply: () => {
                throw new Error("reply failed");
            }
        });

        failing.create(isolate);
        failing._channel.onNotification("boom");

        expect(errorSpy).toHaveBeenCalled();
        expect(failing._channel).toBeNull();

        const disposeError = new IsolateInspector(true, {
            sendReply
        });

        disposeError._channel = {
            dispose: () => {
                throw new Error("dispose failed");
            }
        };

        disposeError.dispose();
        expect(disposeError._channel).toBeNull();
        expect(disposeError.connected).toBe(false);
    });

    test("resolves waitForConnection immediately when already connected and ignores sendMessage when disposed", async () => {
        const inspector = new IsolateInspector(true, {
            sendReply: vi.fn(),
            connectTimeout: 5
        });

        inspector.connected = true;
        await expect(inspector.waitForConnection()).resolves.toBeUndefined();

        inspector.dispose();
        expect(inspector.connected).toBe(false);
        expect(() => inspector.sendMessage("noop")).not.toThrow();
    });

    test("aborts waitForConnection promptly when given an abort signal", async () => {
        const inspector = new IsolateInspector(true, {
                sendReply: vi.fn(),
                connectTimeout: 30000
            }),
            controller = new AbortController(),
            reason = new DOMException("stopped", "AbortError");

        const pending = inspector.waitForConnection(controller.signal);
        controller.abort(reason);

        await expect(pending).rejects.toBe(reason);
        await expect(inspector.waitForConnection(controller.signal)).rejects.toBe(reason);
    });

    test("delegates user mode waitForConnection to session.waitForAttach without polling", async () => {
        const session = new InspectorSession(null, { mode: InspectorModes.user, title: "test" }),
            waitForAttach = vi.spyOn(session, "waitForAttach").mockResolvedValueOnce(undefined),
            controller = new AbortController();

        const inspector = new IsolateInspector(true, {
            sendReply: vi.fn(),
            inspectorSession: session
        });

        await inspector.waitForConnection(controller.signal);
        expect(waitForAttach).toHaveBeenCalledOnce();
        expect(waitForAttach).toHaveBeenCalledWith(controller.signal);
    });
});
