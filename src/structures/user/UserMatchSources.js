import createEnum from "../../util/createEnum.js";

const UserMatchSources = createEnum(["member", "user", "pending", "stored"]);

export default UserMatchSources;
