import createEnum from "../../util/createEnum.js";

const SedModes = createEnum({
    parallel: "parallel",
    sequential: "sequential"
});

const sedModeSpecs = Object.freeze({
    [SedModes.parallel]: {
        flag: "P",
        description: "parallel"
    },
    [SedModes.sequential]: {
        flag: "S",
        description: "sequential"
    }
});

const sedFlagModes = Object.freeze(
    Object.fromEntries(Object.entries(sedModeSpecs).map(([mode, spec]) => [spec.flag, mode]))
);

export { SedModes, sedModeSpecs, sedFlagModes };
