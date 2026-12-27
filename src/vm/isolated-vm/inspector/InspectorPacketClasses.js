import {
    InspectorActionPacketHandler,
    InspectorDebuggerEnablePacketHandler,
    InspectorPausedPacketHandler,
    InspectorResumedPacketHandler
} from "./InspectorPacketHandlers.js";

import ArrayUtil from "../../../util/ArrayUtil.js";

function registerHandlers(map, handlerClasses) {
    for (const handlerClass of handlerClasses) {
        const handler = new handlerClass(),
            methods = ArrayUtil.compactStrings(handlerClass.method ?? handlerClass.methods);

        for (const method of methods) {
            map.set(method, handler);
        }
    }

    return map;
}

const incomingHandlers = registerHandlers(new Map(), [
    InspectorDebuggerEnablePacketHandler,
    InspectorActionPacketHandler
]);

const outgoingHandlers = registerHandlers(new Map(), [InspectorPausedPacketHandler, InspectorResumedPacketHandler]);

export { incomingHandlers, outgoingHandlers };
