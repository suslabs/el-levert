class InspectorPacketState {
    constructor() {
        this.pendingResponses = new Map();
    }

    trackResponse(id, handler) {
        if (typeof id === "number") {
            this.pendingResponses.set(id, handler);
        }
    }

    takeResponse(id) {
        const handler = this.pendingResponses.get(id) ?? null;

        if (handler !== null) {
            this.pendingResponses.delete(id);
        }

        return handler;
    }

    reset() {
        this.pendingResponses.clear();
    }
}

export default InspectorPacketState;
