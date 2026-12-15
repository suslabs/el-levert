import createEnum from "../../util/createEnum.js";

const PermissionManageModes = createEnum({
    strict: "strict",
    sameLevel: "same_level"
});

export default PermissionManageModes;
