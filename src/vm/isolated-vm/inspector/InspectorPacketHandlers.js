class InspectorPacketHandler {
    handleIncoming(session, packet, state) {}

    handleOutgoing(session, packet, state) {}

    handleResponse(session, packet, state) {}
}

class InspectorActionPacketHandler extends InspectorPacketHandler {
    static methods = [
        "Debugger.continueToLocation",
        "Debugger.restartFrame",
        "Debugger.resume",
        "Debugger.stepInto",
        "Debugger.stepOut",
        "Debugger.stepOver"
    ];

    handleIncoming(session) {
        session.resetActionTimeout();
    }
}

class InspectorDebuggerEnablePacketHandler extends InspectorPacketHandler {
    static method = "Debugger.enable";

    handleIncoming(_session, packet, state) {
        if (typeof packet.id === "number") {
            state.set(packet.id, this);
        }
    }

    handleResponse(session, packet) {
        if (packet.error == null) {
            session.markDebuggerReady();
        }
    }
}

class InspectorPausedPacketHandler extends InspectorPacketHandler {
    static method = "Debugger.paused";

    handleOutgoing(session) {
        session.startActionTimeout();
    }
}

class InspectorResumedPacketHandler extends InspectorPacketHandler {
    static method = "Debugger.resumed";

    handleOutgoing(session) {
        session.clearActionTimeout();
    }
}

export {
    InspectorPacketHandler,
    InspectorActionPacketHandler,
    InspectorDebuggerEnablePacketHandler,
    InspectorPausedPacketHandler,
    InspectorResumedPacketHandler
};
