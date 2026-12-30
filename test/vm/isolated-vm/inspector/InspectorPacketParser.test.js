import { describe, expect, test, vi } from "vitest";

import InspectorPacketParser from "../../../../src/vm/isolated-vm/inspector/InspectorPacketParser.js";
import InspectorPacketDispatcher from "../../../../src/vm/isolated-vm/inspector/InspectorPacketDispatcher.js";
import InspectorSession from "../../../../src/vm/isolated-vm/inspector/InspectorSession.js";

import PendingStore from "../../../../src/util/misc/PendingStore.js";

function createContext() {
    const session = new InspectorSession(null, { title: "test" });

    vi.spyOn(session, "clearActionTimeout").mockImplementation(() => {});
    vi.spyOn(session, "markDebuggerReady").mockImplementation(() => {});
    vi.spyOn(session, "resetActionTimeout").mockImplementation(() => {});
    vi.spyOn(session, "startActionTimeout").mockImplementation(() => {});

    return {
        session,
        state: new PendingStore()
    };
}

describe("InspectorPacketParser and InspectorPacketDispatcher", () => {
    test("parses valid JSON strings and buffers and rejects invalid payloads", () => {
        expect(InspectorPacketParser.parse('{"id":1,"method":"Debugger.enable"}')).toEqual({
            id: 1,
            method: "Debugger.enable"
        });
        expect(InspectorPacketParser.parse(Buffer.from('{"method":"Debugger.resumed"}'))).toEqual({
            method: "Debugger.resumed"
        });
        expect(InspectorPacketParser.parse("not-json")).toBeNull();
        expect(InspectorPacketParser.parse("[]")).toBeNull();
        expect(InspectorPacketParser.parse("null")).toBeNull();
        expect(InspectorPacketParser.parse(123)).toBeNull();
    });

    test("resets the action timeout only for execution control packets", () => {
        const { session, state } = createContext();

        for (const raw of [
            '{"id":1,"method":"Debugger.stepOver"}',
            '{"id":2,"method":"Debugger.resume"}',
            '{"id":3,"method":"Debugger.enable"}',
            '{"id":4,"method":"Runtime.evaluate"}'
        ]) {
            InspectorPacketDispatcher.dispatchIncoming(InspectorPacketParser.parse(raw), session, state);
        }

        expect(session.resetActionTimeout).toHaveBeenCalledTimes(2);
    });

    test("arms and clears the action timeout from backend pause notifications", () => {
        const { session, state } = createContext();

        InspectorPacketDispatcher.dispatchOutgoing(
            InspectorPacketParser.parse('{"method":"Debugger.paused","params":{}}'),
            session,
            state
        );
        InspectorPacketDispatcher.dispatchOutgoing(
            InspectorPacketParser.parse(Buffer.from('{"method":"Debugger.resumed"}')),
            session,
            state
        );

        expect(session.startActionTimeout).toHaveBeenCalledOnce();
        expect(session.clearActionTimeout).toHaveBeenCalledOnce();
    });

    test("tracks Debugger.enable and marks ready only on a matching non-error response", () => {
        const { session, state } = createContext();

        InspectorPacketDispatcher.dispatchIncoming({ id: 1, method: "Runtime.enable" }, session, state);
        InspectorPacketDispatcher.dispatchOutgoing({ id: 1, result: {} }, session, state);
        expect(session.markDebuggerReady).not.toHaveBeenCalled();

        InspectorPacketDispatcher.dispatchIncoming({ id: 2, method: "Debugger.enable" }, session, state);
        InspectorPacketDispatcher.dispatchOutgoing({ id: 2, error: { message: "failed" } }, session, state);
        expect(session.markDebuggerReady).not.toHaveBeenCalled();

        InspectorPacketDispatcher.dispatchIncoming({ id: 3, method: "Debugger.enable" }, session, state);
        InspectorPacketDispatcher.dispatchOutgoing({ id: 3, result: { debuggerId: "abc" } }, session, state);
        InspectorPacketDispatcher.dispatchOutgoing({ id: 3, result: { debuggerId: "abc" } }, session, state);
        expect(session.markDebuggerReady).toHaveBeenCalledOnce();

        InspectorPacketDispatcher.dispatchIncoming({ id: 4, method: "Debugger.enable" }, session, state);
        state.clear();
        InspectorPacketDispatcher.dispatchOutgoing({ id: 4, result: {} }, session, state);
        expect(session.markDebuggerReady).toHaveBeenCalledOnce();
    });
});
