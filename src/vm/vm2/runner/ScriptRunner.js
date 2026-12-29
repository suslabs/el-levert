import net from "node:net";
import crypto from "node:crypto";
import path from "node:path";

import { NodeVM } from "vm2";

import Util from "../../../util/Util.js";
import VMUtil from "../../../util/vm/VMUtil.js";

const pendingFuncs = {};

function funcsResolved() {
    return new Promise((resolve, reject) => {
        const timer = setInterval(() => {
            if (Util.empty(Object.keys(pendingFuncs))) {
                clearInterval(timer);
                resolve();
            }
        });
    });
}

function func_cb(socket, name, args) {
    return new Promise((resolve, reject) => {
        const uniqueName = name + "-" + Util.bytesToHex(crypto.randomBytes(5));

        VMUtil.sockWrite(socket, "funcCall", {
            funcCall: {
                name,
                uniqueName,
                args
            }
        });

        pendingFuncs[uniqueName] = resolve;
    });
}

function runScript(socket, script) {
    if (typeof script.funcs !== "undefined") {
        for (const x of script.funcs) {
            script.scope[x] = func_cb.bind(undefined, socket, x);
        }
    }

    if (typeof script.additionalPath !== "undefined") {
        script.options.require.resolve = name => path.resolve(script.additionalPath, name);
    }

    script.scope.es_require = path => import(path);

    const vm = new NodeVM({
        ...script.options,
        sandbox: script.scope
    });

    return vm.run(script.code, "ISOLATED_SCRIPT.js");
}

async function processPacket(socket, data) {
    switch (data.packetType) {
        case "script":
            try {
                const res = await runScript(socket, data.script);
                await funcsResolved();

                VMUtil.sockWrite(socket, "return", {
                    result: res
                });
            } catch (err) {
                VMUtil.sockWrite(socket, "return", {
                    error: {
                        name: err.constructor.name,
                        message: err.message,
                        stack: err.stack
                    }
                });
            } finally {
                socket.end();
            }

            break;
        case "funcReturn":
            pendingFuncs[data.funcReturn.uniqueName](data.funcReturn.data);
            delete pendingFuncs[data.funcReturn.uniqueName];

            break;
    }
}

function listener(socket) {
    let buf = "";

    const recieve = data => {
        buf += String(data);

        if (buf.endsWith("\n")) {
            let data;

            try {
                data = JSON.parse(buf);
                buf = "";
            } catch (err) {
                VMUtil.sockWrite(socket, "return", {
                    error: {
                        name: err.constructor.name,
                        message: err.message,
                        stack: err.stack
                    }
                });

                socket.end();
                return;
            }

            processPacket(socket, data);
        }
    };

    socket.on("data", recieve);
}

const server = net.createServer(listener),
    socketName = Util.bytesToHex(crypto.randomBytes(20));

server.on("listening", _ => {
    console.log(`/tmp/vm2-${socketName}.sock`);
});

server.listen(`/tmp/vm2-${socketName}.sock`);
