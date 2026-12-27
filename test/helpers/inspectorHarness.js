import { once } from "node:events";

import WebSocket from "ws";

function createProtocolClient(url) {
    const socket = new WebSocket(url);
    const pending = new Map();
    const contexts = [];
    const contextWaiters = [];

    let id = 0,
        autoResume = false;

    socket.on("message", data => {
        const msg = JSON.parse(data.toString("utf-8"));

        if (msg.id != null) {
            pending.get(msg.id)?.(msg);
            pending.delete(msg.id);
        } else if (autoResume && msg.method === "Debugger.paused") {
            socket.send(JSON.stringify({ id: ++id, method: "Debugger.resume" }));
        } else if (msg.method === "Runtime.executionContextCreated" && msg.params.context.name === "<isolated-vm>") {
            const ctxId = msg.params.context.id;
            const waiter = contextWaiters.shift();

            if (waiter) {
                waiter(ctxId);
            } else {
                contexts.push(ctxId);
            }
        }
    });

    function send(method, params) {
        const msgId = ++id;
        const res = new Promise(resolve => pending.set(msgId, resolve));
        socket.send(JSON.stringify({ id: msgId, method, params }));
        return res;
    }

    return {
        open: () => once(socket, "open"),
        close: () => socket.close(),
        enableDebugger: (resumeOnPause = false) => {
            autoResume = resumeOnPause;
            return send("Debugger.enable");
        },

        async evaluate(expression) {
            await send("Runtime.enable");

            const contextId = contexts.shift() ?? (await new Promise(resolve => contextWaiters.push(resolve)));
            const res = await send("Runtime.evaluate", { contextId, expression, returnByValue: true });

            return res.result.result.value;
        }
    };
}

export default createProtocolClient;
