import ExitError from "./functionErrors/ExitError.js";
import ManevraError from "./functionErrors/ManevraError.js";

import TypeTester from "../../util/TypeTester.js";

const custom = Object.freeze({
    exit: TypeTester.className(ExitError),
    reply: TypeTester.className(ManevraError)
});

const VMErrors = Object.freeze({
    timeout: {
        in: "Script execution timed out.",
        out: "Script execution timed out"
    },

    memLimit: {
        in: "Isolate was disposed during execution due to memory limit",
        out: "Memory limit reached"
    },

    custom,
    customNames: new Set(Object.values(custom))
});

const vmErrorMessages = new Map(
    Object.entries(VMErrors)
        .filter(([name]) => name !== "custom" && name !== "customNames")
        .map(([, info]) => [info.in, info.out])
);

export { VMErrors, vmErrorMessages };
