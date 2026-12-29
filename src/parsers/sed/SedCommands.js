import createEnum from "../../util/createEnum.js";

const SedCommands = createEnum({
    sed: "sed",
    rep: "rep"
});

const sedCommandSpecs = Object.freeze({
    [SedCommands.sed]: {
        prefix: "sed",
        literal: false,
        defaultFlags: "i"
    },
    [SedCommands.rep]: {
        prefix: "rep",
        literal: true,
        defaultFlags: "gi"
    }
});

export { SedCommands, sedCommandSpecs };
