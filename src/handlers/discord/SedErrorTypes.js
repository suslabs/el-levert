import createEnum from "../../util/createEnum.js";

const SedErrorTypes = createEnum({
    invalidInput: "invalidInput",
    invalidFlags: "invalidFlags",
    invalidRegex: "invalidRegex",
    noMatch: "noMatch"
});

export default SedErrorTypes;
