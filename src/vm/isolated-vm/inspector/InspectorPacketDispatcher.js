import { incomingHandlers, outgoingHandlers } from "./InspectorPacketClasses.js";

class InspectorPacketDispatcher {
    static dispatchIncoming(packet, session, state) {
        this._getHandler(packet, incomingHandlers)?.handleIncoming(session, packet, state);
    }

    static dispatchOutgoing(packet, session, state) {
        if (typeof packet.id === "number") {
            state.takeResponse(packet.id)?.handleResponse(session, packet, state);
        }

        this._getHandler(packet, outgoingHandlers)?.handleOutgoing(session, packet, state);
    }

    static _getHandler(packet, handlers) {
        const method = packet.method;
        return typeof method === "string" ? (handlers.get(method) ?? null) : null;
    }
}

export default InspectorPacketDispatcher;
