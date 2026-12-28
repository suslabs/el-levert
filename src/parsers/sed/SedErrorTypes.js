import createEnum from "../../util/createEnum.js";

const SedErrorTypes = createEnum({
    invalidInput: "invalidInput",
    invalidRule: "invalidRule",
    invalidFlags: "invalidFlags",
    invalidRegex: "invalidRegex"
});

export default SedErrorTypes;
