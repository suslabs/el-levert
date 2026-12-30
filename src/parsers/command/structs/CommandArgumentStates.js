import createEnum from "../../../util/createEnum.js";

const CommandArgumentStates = createEnum({
    resolved: "resolved",
    pendingRead: "pending_read",
    pendingCoerce: "pending_coerce"
});

export default CommandArgumentStates;
